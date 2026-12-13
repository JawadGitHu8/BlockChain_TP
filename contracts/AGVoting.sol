// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IWhitelistRegistry} from "./interfaces/IWhitelistRegistry.sol";
import {ITantiemeToken} from "./interfaces/ITantiemeToken.sol";

/// @title AGVoting
/// @notice Moteur de vote d'une assemblée générale de copropriété.
/// @dev Cycle de vie d'une résolution :
///      EnCours ──closeResolution──▶ Approuvee | Rejetee ──(tous les jetons restitués)──▶ Cloturee
///      - Le résultat (PV) est figé dès `closeResolution` ; `approved` le conserve ensuite.
///      - La restitution est bornée en gas : `closeResolution` en traite un premier lot,
///        `processReturns` (n'importe qui) termine, et `claimBack` permet à chaque votant
///        de récupérer lui-même ses jetons (pull pattern de secours).
///      Règle de majorité : Pour > Contre, les abstentions ne comptent pas parmi les suffrages
///      exprimés (majorité de l'article 24 de la loi du 10 juillet 1965).
contract AGVoting is ReentrancyGuard {
    enum Choice {
        None,
        Pour,
        Contre,
        Abstention
    }

    enum Status {
        EnCours,
        Approuvee,
        Rejetee,
        Cloturee
    }

    /// @dev Empaquetage : 2 slots de stockage + la chaîne `title`.
    struct Resolution {
        string title;
        uint128 pour;
        uint128 contre;
        uint128 abstention;
        uint32 returnCursor; // prochain index de `_voters[id]` à examiner
        uint64 createdAt;
        Status status;
        bool approved;
    }

    /// @dev 1 slot : montant déposé + choix. `amount == 0` après restitution.
    struct Deposit {
        uint128 amount;
        Choice choice;
    }

    /// @notice Nombre de restitutions traitées par `closeResolution` (borne de gas).
    uint256 public constant DEFAULT_BATCH = 100;

    IWhitelistRegistry public immutable registry;
    ITantiemeToken public immutable token;

    // Informations de la copropriété rattachées au contrat
    string public numeroImmatriculation;
    string public adresseBien;
    string public referenceAG;

    uint256 public resolutionCount;

    /// @notice Résolutions en cours de vote. Tant qu'il n'est pas à 0, la liste blanche est figée.
    uint256 public openResolutions;
    mapping(uint256 => Resolution) private _resolutions;
    mapping(uint256 => address[]) private _voters;
    mapping(uint256 => mapping(address => Deposit)) private _deposits;

    event ResolutionCreated(uint256 indexed id, string title);
    event VoteCast(uint256 indexed id, address indexed voter, Choice choice, uint256 weight);
    event ResolutionClosed(uint256 indexed id, bool approved, uint256 pour, uint256 contre, uint256 abstention);
    event TokensReturned(uint256 indexed id, address indexed voter, uint256 amount);
    event TokensBurned(uint256 indexed id, address indexed voter, uint256 amount);
    event ResolutionFinalized(uint256 indexed id);

    error NotSyndic();
    error NotCoproprietaire();
    error UnknownResolution();
    error WrongStatus();
    error InvalidChoice();
    error AlreadyVoted();
    error NoTokens();
    error NothingToClaim();
    error EmptyTitle();

    modifier onlySyndic() {
        if (!registry.isSyndic(msg.sender)) revert NotSyndic();
        _;
    }

    constructor(
        IWhitelistRegistry registry_,
        ITantiemeToken token_,
        string memory numeroImmatriculation_,
        string memory adresseBien_,
        string memory referenceAG_
    ) {
        registry = registry_;
        token = token_;
        numeroImmatriculation = numeroImmatriculation_;
        adresseBien = adresseBien_;
        referenceAG = referenceAG_;
    }

    // ───────────────────────────── Syndic : créer ─────────────────────────────

    function createResolution(string calldata title) external onlySyndic returns (uint256 id) {
        if (bytes(title).length == 0) revert EmptyTitle();
        id = ++resolutionCount;
        Resolution storage r = _resolutions[id];
        r.title = title;
        r.createdAt = uint64(block.timestamp);
        openResolutions++;
        emit ResolutionCreated(id, title);
    }

    // ───────────────────────────── Copropriétaire : voter ─────────────────────────────

    /// @notice Dépose TOUS ses jetons sur le contrat pour la résolution `id`.
    /// @dev Prérequis : `token.approve(address(this), solde)`. Un seul vote par adresse et résolution.
    function vote(uint256 id, Choice choice) external nonReentrant {
        Resolution storage r = _get(id);
        if (r.status != Status.EnCours) revert WrongStatus();
        if (choice == Choice.None) revert InvalidChoice();
        if (!registry.isCoproprietaire(msg.sender) || !registry.isWhitelisted(msg.sender)) {
            revert NotCoproprietaire();
        }
        Deposit storage d = _deposits[id][msg.sender];
        if (d.choice != Choice.None) revert AlreadyVoted();

        uint256 weight = token.balanceOf(msg.sender);
        if (weight == 0) revert NoTokens();

        // Effects avant interaction
        d.amount = uint128(weight);
        d.choice = choice;
        _voters[id].push(msg.sender);
        if (choice == Choice.Pour) r.pour += uint128(weight);
        else if (choice == Choice.Contre) r.contre += uint128(weight);
        else r.abstention += uint128(weight);

        // Interaction : le jeton est ERC-20 standard, dépôt via transferFrom
        require(token.transferFrom(msg.sender, address(this), weight), "transferFrom failed");
        emit VoteCast(id, msg.sender, choice, weight);
    }

    // ───────────────────────────── Syndic : clôturer ─────────────────────────────

    /// @notice Clôture le vote : fige le résultat puis restitue un premier lot de jetons.
    /// @param batchSize Nombre maximal de votants traités (0 = DEFAULT_BATCH). Le reste se règle
    ///        via `processReturns` ou `claimBack`.
    function closeResolution(uint256 id, uint256 batchSize) external onlySyndic nonReentrant {
        Resolution storage r = _get(id);
        if (r.status != Status.EnCours) revert WrongStatus();

        // Effects : statut et résultat figés AVANT tout transfert
        bool approved = r.pour > r.contre;
        r.approved = approved;
        r.status = approved ? Status.Approuvee : Status.Rejetee;
        openResolutions--;
        emit ResolutionClosed(id, approved, r.pour, r.contre, r.abstention);

        _processReturns(id, r, batchSize == 0 ? DEFAULT_BATCH : batchSize);
    }

    /// @notice Poursuit la restitution (lots). Permissionless : les jetons ne vont qu'à leurs propriétaires.
    function processReturns(uint256 id, uint256 batchSize) external nonReentrant {
        Resolution storage r = _get(id);
        if (r.status != Status.Approuvee && r.status != Status.Rejetee) revert WrongStatus();
        _processReturns(id, r, batchSize);
    }

    /// @notice Pull pattern : un votant récupère ses propres jetons après la clôture.
    function claimBack(uint256 id) external nonReentrant {
        Resolution storage r = _get(id);
        if (r.status == Status.EnCours) revert WrongStatus();
        if (_deposits[id][msg.sender].amount == 0) revert NothingToClaim();
        _return(id, msg.sender);
        _tryFinalize(id, r);
    }

    // ───────────────────────────── Lecture / métriques ─────────────────────────────

    /// @notice Informations générales d'une résolution.
    /// @return title Intitulé
    /// @return status En cours, Approuvée, Rejetée ou Clôturée
    /// @return approved Résultat du PV (significatif une fois le vote clos)
    /// @return voterCount Nombre de votants
    /// @return createdAt Horodatage de création
    function getResolution(
        uint256 id
    )
        external
        view
        returns (string memory title, Status status, bool approved, uint256 voterCount, uint256 createdAt)
    {
        Resolution storage r = _get(id);
        return (r.title, r.status, r.approved, _voters[id].length, r.createdAt);
    }

    /// @notice Tantièmes totaux exprimés par choix.
    function getResults(
        uint256 id
    ) external view returns (uint256 pour, uint256 contre, uint256 abstention) {
        Resolution storage r = _get(id);
        return (r.pour, r.contre, r.abstention);
    }

    function getVoters(uint256 id) external view returns (address[] memory) {
        _get(id);
        return _voters[id];
    }

    function getDeposit(uint256 id, address voter) external view returns (uint256 amount, Choice choice) {
        Deposit storage d = _deposits[id][voter];
        return (d.amount, d.choice);
    }

    function pendingReturns(uint256 id) external view returns (uint256) {
        Resolution storage r = _get(id);
        return _voters[id].length - r.returnCursor;
    }

    // ───────────────────────────── Interne ─────────────────────────────

    function _get(uint256 id) private view returns (Resolution storage r) {
        if (id == 0 || id > resolutionCount) revert UnknownResolution();
        r = _resolutions[id];
    }

    function _processReturns(uint256 id, Resolution storage r, uint256 batchSize) private {
        address[] storage voters = _voters[id];
        uint256 cursor = r.returnCursor;
        uint256 end = cursor + batchSize;
        if (end > voters.length) end = voters.length;

        r.returnCursor = uint32(end); // effect avant les transferts
        for (uint256 i = cursor; i < end; i++) {
            if (_deposits[id][voters[i]].amount != 0) _return(id, voters[i]);
        }
        _tryFinalize(id, r);
    }

    /// @dev Restitue (ou détruit si l'ex-copropriétaire a été retiré) le dépôt d'un votant.
    ///      Checks-effects-interactions : le dépôt est remis à zéro avant le transfert.
    function _return(uint256 id, address voter) private {
        Deposit storage d = _deposits[id][voter];
        uint256 amount = d.amount;
        d.amount = 0;
        if (registry.isWhitelisted(voter)) {
            require(token.transfer(voter, amount), "transfer failed");
            emit TokensReturned(id, voter, amount);
        } else {
            token.burnFromEngine(amount);
            emit TokensBurned(id, voter, amount);
        }
    }

    /// @dev Passe à Cloturee quand tous les votants ont été examinés et plus aucun dépôt n'est dû.
    function _tryFinalize(uint256 id, Resolution storage r) private {
        if (r.status == Status.Cloturee || r.returnCursor < _voters[id].length) return;
        // Le curseur est au bout ; vérifier qu'aucun dépôt n'est resté (cas claimBack avant lot : impossible,
        // car le lot saute les dépôts à 0). Donc tout est restitué.
        r.status = Status.Cloturee;
        emit ResolutionFinalized(id);
    }
}
