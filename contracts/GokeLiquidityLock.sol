// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Thin wrapper that locks PancakeSwap V2 LP tokens into PinkLock on BSC.
/// @dev This contract is NOT the custodian of the locked LP tokens. PinkLock is.
///      Before calling lock(), the owner must transfer 100% of the LP tokens to this contract.
interface IPinkLock {
    function lock(address token, uint256 amount, uint256 unlockTime, address beneficiary) external;
}

contract GokeLiquidityLock is Ownable {
    using SafeERC20 for IERC20;

    address public immutable lpToken;      // PancakeSwap V2 pair (LP token) address
    address public immutable pinkLock;     // PinkLock router on BSC
    address public beneficiary;            // project owner — can reclaim LP after expiry
    uint256 public unlockTime;             // block.timestamp + duration
    bool public isLocked;                  // true after lock() has been called

    uint256 public constant MIN_LOCK_DURATION = 30 days;

    // PinkLock on BSC mainnet. CONFIRM this address against PinkLock's official docs before deployment.
    address internal constant PINKLOCK_BSC = 0x71b07974b85678494d6A740ce2249594356C79c6;

    event Locked(
        address indexed lpToken,
        address indexed pinkLock,
        address indexed beneficiary,
        uint256 amount,
        uint256 unlockTime
    );

    constructor(address _lpToken) Ownable(msg.sender) {
        require(_lpToken != address(0), "Invalid LP token");
        lpToken = _lpToken;
        pinkLock = PINKLOCK_BSC;
        beneficiary = msg.sender; // owner who deploys is the beneficiary
    }

    /// @notice Locks all LP tokens held by this wrapper into PinkLock.
    /// @dev Callable only once, only by the owner. The owner must have transferred
    ///      100% of the PancakeSwap V2 LP tokens to this contract before calling this
    ///      function (so the wrapper holds the full LP balance).
    /// @param duration Lock duration in seconds. Must be at least 30 days.
    function lock(uint256 duration) external onlyOwner {
        require(!isLocked, "Already locked");
        require(duration >= MIN_LOCK_DURATION, "Duration must be at least 30 days");

        uint256 balance = IERC20(lpToken).balanceOf(address(this));
        require(balance > 0, "Wrapper holds no LP tokens");

        unlockTime = block.timestamp + duration;
        isLocked = true; // set before external call

        IERC20(lpToken).approve(pinkLock, balance);
        IPinkLock(pinkLock).lock(lpToken, balance, unlockTime, beneficiary);

        emit Locked(lpToken, pinkLock, beneficiary, balance, unlockTime);
    }

    /// @notice Returns the current lock details.
    /// @return lp      LP token (PancakeSwap V2 pair) address
    /// @return pink    PinkLock address
    /// @return benef   beneficiary (project owner)
    /// @return unlock  unlock timestamp
    /// @return locked  whether the lock has been created
    function getLockDetails()
        external
        view
        returns (
            address lp,
            address pink,
            address benef,
            uint256 unlock,
            bool locked
        )
    {
        return (lpToken, pinkLock, beneficiary, unlockTime, isLocked);
    }
}
