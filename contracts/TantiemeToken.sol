// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IWhitelistRegistry} from "./interfaces/IWhitelistRegistry.sol";
import {IVoteStatus} from "./interfaces/IVoteStatus.sol";

/// @title TantiemeToken
/// @notice ERC-20 de la copropriété : 1 jeton = 1 tantième (decimals = 0).
/// @dev Verrouillage : un jeton ne peut JAMAIS arriver sur une adresse hors whitelist,
///      sauf le moteur de vote (dépôt temporaire). Appliqué dans `_update`, donc valable pour
///      transfer, transferFrom et mint.
///      Entre deux adresses, un jeton ne circule QUE vers le moteur de vote (dépôt) ou depuis lui
///      (restitution) : un copropriétaire ne peut pas céder ses tantièmes à un autre.
contract TantiemeToken is ERC20 {
    IWhitelistRegistry public immutable registry;

    /// @notice Contrat de vote autorisé à recevoir des jetons en dépôt.
    address public votingEngine;

    /// @dev Tantièmes déjà distribués (mint) à une adresse, pour ne jamais dépasser son quota.
    mapping(address => bool) public distributed;

    error NotSyndic();
    error NotVotingEngine();
    error NotWhitelisted(address account);
    error StillWhitelisted(address account);
    error EngineAlreadySet();
    error ZeroAddress();
    error TransferRestricted(address from, address to);
    error VoteInProgress();

    event VotingEngineSet(address indexed engine);

    modifier onlySyndic() {
        if (!registry.isSyndic(msg.sender)) revert NotSyndic();
        _;
    }

    constructor(IWhitelistRegistry registry_) ERC20("Tantieme Copropriete", "TNT") {
        if (address(registry_) == address(0)) revert ZeroAddress();
        registry = registry_;
    }

    /// @notice 1 jeton = 1 tantième : pas de décimales.
    function decimals() public pure override returns (uint8) {
        return 0;
    }

    /// @notice Enregistre le contrat de vote (une seule fois).
    function setVotingEngine(address engine) external onlySyndic {
        if (votingEngine != address(0)) revert EngineAlreadySet();
        if (engine == address(0)) revert ZeroAddress();
        votingEngine = engine;
        emit VotingEngineSet(engine);
    }

    /// @notice Distribution initiale : mint exactement les tantièmes inscrits dans la whitelist.
    function distribute(address[] calldata owners) external onlySyndic {
        if (votingEngine != address(0) && IVoteStatus(votingEngine).openResolutions() != 0) {
            revert VoteInProgress();
        }
        for (uint256 i = 0; i < owners.length; i++) {
            address o = owners[i];
            uint256 t = registry.tantiemesOf(o);
            if (t == 0) revert NotWhitelisted(o);
            if (distributed[o]) continue; // idempotent : jamais de double distribution
            distributed[o] = true;
            _mint(o, t);
        }
    }

    /// @notice Détruit le solde d'une adresse retirée de la whitelist (lot vendu).
    function burnRemoved(address account) external onlySyndic {
        if (registry.isWhitelisted(account)) revert StillWhitelisted(account);
        uint256 bal = balanceOf(account);
        if (bal > 0) _burn(account, bal);
    }

    /// @notice Appelé par le moteur de vote pour détruire des jetons déposés par un ex-copropriétaire.
    function burnFromEngine(uint256 amount) external {
        if (msg.sender != votingEngine) revert NotVotingEngine();
        _burn(msg.sender, amount);
    }

    /// @dev Hook OZ v5, point de passage de tout mouvement de jetons.
    ///      1. Tout destinataire (hors burn) doit être whitelisté ou être le moteur de vote.
    ///      2. Faille n° 2 : hors mint et burn, seuls le dépôt vers le moteur et la restitution
    ///         depuis le moteur sont permis. Sans cette règle, Alice pourrait envoyer ses 300 jetons
    ///         à Bob, qui voterait avec 550 au lieu de ses 250 tantièmes.
    function _update(address from, address to, uint256 value) internal override {
        if (to != address(0) && to != votingEngine && !registry.isWhitelisted(to)) {
            revert NotWhitelisted(to);
        }
        if (from != address(0) && to != address(0) && from != votingEngine && to != votingEngine) {
            revert TransferRestricted(from, to);
        }
        super._update(from, to, value);
    }
}
