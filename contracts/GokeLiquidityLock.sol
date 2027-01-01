// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Thin wrapper that locks PancakeSwap V2 LP tokens into PinkLock V2 on BSC.
/// @dev PinkLock is the custodian of the locked LP tokens, not this contract.
///      GokeLiquidityLock only initiates the lock and can reclaim it after expiry.
interface IPinkLock {
    /// @notice Lock tokens into PinkLock V2.
    /// @param owner   The token owner / beneficiary who can withdraw after expiry.
    /// @param token   The token address (PancakeSwap V2 LP pair).
    /// @param isLpToken Whether the token is an LP token.
    /// @param amount  Amount to lock.
    /// @param unlockDate Unix timestamp when the lock expires.
    /// @param description Human-readable lock description.
    /// @return id     The lock ID assigned by PinkLock.
    function lock(
        address owner,
        address token,
        bool isLpToken,
        uint256 amount,
        uint256 unlockDate,
        string calldata description
    ) external returns (uint256 id);

    /// @notice Withdraw a previously created lock.
    /// @param id The lock ID returned by lock().
    function unlock(uint256 id) external;
}

contract GokeLiquidityLock is Ownable {
    using SafeERC20 for IERC20;

    address public immutable lpToken;   // PancakeSwap V2 pair (LP token) address
    address public pinkLock;            // PinkLock V2 on BSC
    address public beneficiary;         // project owner — can reclaim LP after expiry
    uint256 public unlockTime;          // block.timestamp + duration
    uint256 public lockId;              // PinkLock lock ID
    bool public isLocked;               // true after lock() has been called

    uint256 public constant MIN_LOCK_DURATION = 30 days;
    uint256 public constant DEFAULT_LOCK_DURATION = 63072000; // 2 years = 63,072,000 seconds

    // PinkLock V2 on BSC mainnet — verified on BscScan write ABI.
    // Confirm against PinkLock's official docs before mainnet deployment.
    address internal constant PINKLOCK = 0x407993575c91ce7643a4d4cCACc9A98c36eE1BBE;

    event Locked(
        address indexed lpToken,
        address indexed pinkLock,
        address indexed beneficiary,
        uint256 amount,
        uint256 unlockTime,
        uint256 lockId
    );

    event Unlocked(
        address indexed lpToken,
        uint256 indexed lockId
    );

    constructor(address _lpToken) Ownable(msg.sender) {
        require(_lpToken != address(0), "Invalid LP token");
        lpToken = _lpToken;
        pinkLock = PINKLOCK;
        beneficiary = msg.sender;
    }

    /// @notice Locks the owner's LP tokens into PinkLock via this wrapper.
    /// @dev Only the owner can call this, and only once. The wrapper pulls ALL LP
    ///      tokens held by the owner into itself, approves PinkLock, then deposits
    ///      them into PinkLock. The owner is the beneficiary and can withdraw from
    ///      PinkLock directly after expiry.
    /// @param duration Lock duration in seconds. Must be at least 30 days.
    function lock(uint256 duration) external onlyOwner {
        require(!isLocked, "Already locked");
        require(duration >= MIN_LOCK_DURATION, "Duration must be at least 30 days");

        uint256 amt = IERC20(lpToken).balanceOf(owner());
        require(amt > 0, "no LP");

        IERC20(lpToken).safeTransferFrom(owner(), address(this), amt);
        IERC20(lpToken).approve(pinkLock, amt);

        uint256 id = IPinkLock(pinkLock).lock(
            owner(),
            lpToken,
            true,
            amt,
            block.timestamp + duration,
            "Goke DEX LP lock"
        );

        lockId = id;
        unlockTime = block.timestamp + duration;
        isLocked = true;

        emit Locked(lpToken, pinkLock, beneficiary, amt, unlockTime, id);
    }

    /// @notice Reclaims the locked LP from PinkLock after expiry.
    /// @dev Only callable by the owner and only after the lock has been created.
    ///      PinkLock enforces the unlock date on its side.
    function unlock() external onlyOwner {
        require(isLocked, "Not locked");
        IPinkLock(pinkLock).unlock(lockId);
        isLocked = false;
        emit Unlocked(lpToken, lockId);
    }

    /// @notice Returns the current lock details.
    /// @return lp      LP token (PancakeSwap V2 pair) address
    /// @return pink    PinkLock address
    /// @return benef   beneficiary (project owner)
    /// @return unlock  unlock timestamp
    /// @return lid     PinkLock lock ID
    /// @return locked  whether the lock has been created
    function getLockDetails()
        external
        view
        returns (
            address lp,
            address pink,
            address benef,
            uint256 unlock,
            uint256 lid,
            bool locked
        )
    {
        return (lpToken, pinkLock, beneficiary, unlockTime, lockId, isLocked);
    }
}
