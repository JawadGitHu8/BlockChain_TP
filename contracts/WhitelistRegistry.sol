// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IWhitelistRegistry} from "./interfaces/IWhitelistRegistry.sol";
import {IVoteStatus} from "./interfaces/IVoteStatus.sol";

/// @title WhitelistRegistry
/// @notice Registre des copropriétaires (liste blanche + tantièmes) et source unique des rôles.
/// @dev Racine de confiance du système : le propriétaire (Ownable) est le syndic en exercice.
///      `transferOwnership` transfère aussi DEFAULT_ADMIN_ROLE et SYNDIC_ROLE (passage de relais).
///      Les rôles ne se gèrent QUE par la liste blanche et `transferOwnership` : grantRole, revokeRole
///      et renounceRole sont désactivées (un seul syndic à la fois).
///      La liste blanche est figée tant qu'une résolution est ouverte dans le moteur de vote.
contract WhitelistRegistry is Ownable, AccessControl, IWhitelistRegistry {
    bytes32 public constant SYNDIC_ROLE = keccak256("SYNDIC_ROLE");
    bytes32 public constant COPROPRIETAIRE_ROLE = keccak256("COPROPRIETAIRE_ROLE");

    /// @dev Adresse => tantièmes. 0 = non inscrit (un tantième est toujours > 0).
    mapping(address => uint256) private _tantiemes;

    /// @notice Somme des tantièmes de tous les copropriétaires inscrits.
    uint256 public totalTantiemes;

    /// @notice Moteur de vote consulté pour figer la liste blanche pendant un scrutin.
    address public votingEngine;

    event CoproprietaireAdded(address indexed account, uint256 tantiemes);
    event CoproprietaireRemoved(address indexed account, uint256 tantiemes);
    event VotingEngineSet(address indexed engine);

    error ZeroAddress();
    error ZeroTantiemes();
    error AlreadyWhitelisted(address account);
    error NotWhitelisted(address account);
    error LengthMismatch();
    error RenounceDisabled();
    error EngineAlreadySet();
    error VoteInProgress();
    error RoleManagedByRegistry();

    /// @dev Faille n° 1 : pas d'inscription ni de retrait pendant un vote, sinon un lot vendu
    ///      en cours de scrutin pourrait voter deux fois (vendeur puis acheteur).
    modifier whenNoOpenVote() {
        if (votingEngine != address(0) && IVoteStatus(votingEngine).openResolutions() != 0) {
            revert VoteInProgress();
        }
        _;
    }

    constructor(address initialSyndic) Ownable(initialSyndic) {
        // Les rôles du syndic initial sont attribués par _transferOwnership (appelé par Ownable).
    }

    // ───────────────────────────── Lien avec le moteur de vote ─────────────────────────────

    /// @notice Enregistre le moteur de vote (une seule fois).
    function setVotingEngine(address engine) external onlyRole(SYNDIC_ROLE) {
        if (votingEngine != address(0)) revert EngineAlreadySet();
        if (engine == address(0)) revert ZeroAddress();
        votingEngine = engine;
        emit VotingEngineSet(engine);
    }

    // ───────────────────────────── Gestion de la whitelist ─────────────────────────────

    /// @notice Inscrit un copropriétaire avec ses tantièmes.
    function addCoproprietaire(address account, uint256 tantiemes) external onlyRole(SYNDIC_ROLE) whenNoOpenVote {
        _add(account, tantiemes);
    }

    /// @notice Inscrit plusieurs copropriétaires en une transaction.
    function addCoproprietaires(
        address[] calldata accounts,
        uint256[] calldata tantiemes
    ) external onlyRole(SYNDIC_ROLE) whenNoOpenVote {
        if (accounts.length != tantiemes.length) revert LengthMismatch();
        for (uint256 i = 0; i < accounts.length; i++) {
            _add(accounts[i], tantiemes[i]);
        }
    }

    /// @notice Retire un copropriétaire (vente du lot, etc.). Ses jetons restants seront détruits
    ///         via `TantiemeToken.burnRemoved` ; ceux déposés dans un vote le seront à la clôture.
    function removeCoproprietaire(address account) external onlyRole(SYNDIC_ROLE) whenNoOpenVote {
        uint256 t = _tantiemes[account];
        if (t == 0) revert NotWhitelisted(account);
        delete _tantiemes[account];
        totalTantiemes -= t;
        _revokeRole(COPROPRIETAIRE_ROLE, account);
        emit CoproprietaireRemoved(account, t);
    }

    function _add(address account, uint256 tantiemes) private {
        if (account == address(0)) revert ZeroAddress();
        if (tantiemes == 0) revert ZeroTantiemes();
        if (_tantiemes[account] != 0) revert AlreadyWhitelisted(account);
        _tantiemes[account] = tantiemes;
        totalTantiemes += tantiemes;
        _grantRole(COPROPRIETAIRE_ROLE, account);
        emit CoproprietaireAdded(account, tantiemes);
    }

    // ───────────────────────────── Lecture (IWhitelistRegistry) ─────────────────────────────

    function isWhitelisted(address account) external view returns (bool) {
        return _tantiemes[account] != 0;
    }

    function isSyndic(address account) external view returns (bool) {
        return hasRole(SYNDIC_ROLE, account);
    }

    function isCoproprietaire(address account) external view returns (bool) {
        return hasRole(COPROPRIETAIRE_ROLE, account);
    }

    function tantiemesOf(address account) external view returns (uint256) {
        return _tantiemes[account];
    }

    // ───────────────────────────── Passage de relais entre syndics ─────────────────────────────

    /// @dev Le nouvel owner reçoit DEFAULT_ADMIN_ROLE + SYNDIC_ROLE, l'ancien les perd.
    ///      Appelé aussi par le constructeur d'Ownable (ancien owner = address(0)).
    function _transferOwnership(address newOwner) internal override {
        address previous = owner();
        super._transferOwnership(newOwner);
        if (previous != address(0)) {
            _revokeRole(SYNDIC_ROLE, previous);
            _revokeRole(DEFAULT_ADMIN_ROLE, previous);
        }
        _grantRole(DEFAULT_ADMIN_ROLE, newOwner);
        _grantRole(SYNDIC_ROLE, newOwner);
    }

    // ───────────────────────────── Rôles verrouillés (faille n° 3) ─────────────────────────────
    // Sans ces surcharges, l'admin pourrait créer un second syndic avec grantRole, qui survivrait
    // au passage de relais. Les rôles découlent uniquement de la liste blanche et de l'ownership.

    function grantRole(bytes32, address) public pure override {
        revert RoleManagedByRegistry();
    }

    function revokeRole(bytes32, address) public pure override {
        revert RoleManagedByRegistry();
    }

    function renounceRole(bytes32, address) public pure override {
        revert RoleManagedByRegistry();
    }

    /// @dev Désactivé : un registre sans syndic serait bloqué définitivement.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }
}
