// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

/// @title IVoteStatus
/// @notice Vue minimale du moteur de vote : nombre de résolutions encore ouvertes.
/// @dev Utilisée par le registre et le jeton pour figer la liste blanche pendant un scrutin.
interface IVoteStatus {
    function openResolutions() external view returns (uint256);
}
