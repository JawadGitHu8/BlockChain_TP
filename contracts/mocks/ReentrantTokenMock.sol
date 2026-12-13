// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.24;

interface IVotingReentry {
    function processReturns(uint256 id, uint256 batchSize) external;
}

/// @dev MOCK DE TEST UNIQUEMENT. Faux token qui tente de rappeler le moteur de vote
///      pendant la restitution, pour prouver que le ReentrancyGuard bloque l'attaque.
contract ReentrantTokenMock {
    mapping(address => uint256) public balanceOf;
    address public target;
    uint256 public targetId;
    bool public reentered; // true = l'attaque a réussi (ne doit jamais arriver)
    bool public blocked; // true = la réentrance a été rejetée
    bool private _attacked;

    function configure(address target_, uint256 id_) external {
        target = target_;
        targetId = id_;
    }

    function setBalance(address a, uint256 v) external {
        balanceOf[a] = v;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        if (!_attacked) {
            _attacked = true;
            try IVotingReentry(target).processReturns(targetId, 10) {
                reentered = true;
            } catch {
                blocked = true;
            }
        }
        return true;
    }

    function burnFromEngine(uint256) external {}
}
