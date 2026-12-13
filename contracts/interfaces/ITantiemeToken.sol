// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title ITantiemeToken
/// @notice Vue du token de tantièmes utilisée par le moteur de vote.
interface ITantiemeToken is IERC20 {
    /// @notice Détruit des jetons détenus par le moteur de vote (copropriétaire sorti de la whitelist).
    function burnFromEngine(uint256 amount) external;
}
