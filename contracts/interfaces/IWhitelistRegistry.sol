// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

/// @title IWhitelistRegistry
/// @notice Vue minimale du registre de la copropriété, utilisée par le token et le moteur de vote.
interface IWhitelistRegistry {
    function isWhitelisted(address account) external view returns (bool);

    function isSyndic(address account) external view returns (bool);

    function isCoproprietaire(address account) external view returns (bool);

    function tantiemesOf(address account) external view returns (uint256);
}
