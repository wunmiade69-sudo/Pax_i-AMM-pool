// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20, IERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract GokeLiquidityLock is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant MIN_LOCK = 30 days;
    uint256 public nextId = 1;

    struct Lock {
        address pair;
        address owner;
        uint128 amount;
        uint64 unlockAt;
    }

    mapping(uint256 => Lock) private locks;
    event Locked(uint256 indexed id, address indexed pair, address indexed owner, uint256 amount, uint64 unlockAt);
    event Withdrawn(uint256 indexed id);

    /// @notice Deposit LP tokens. The owner cannot change the unlock time or withdraw early.
    /// @param unlockAt Unix seconds. Use type(uint64).max for a permanent lock.
    function lock(address pair, uint256 amount, uint64 unlockAt) external nonReentrant returns (uint256 id) {
        require(pair.code.length > 0 && amount > 0 && amount <= type(uint128).max, "Invalid lock");
        require(unlockAt >= block.timestamp + MIN_LOCK, "Minimum lock is 30 days");
        IERC20(pair).safeTransferFrom(msg.sender, address(this), amount);
        id = nextId++;
        locks[id] = Lock(pair, msg.sender, uint128(amount), unlockAt);
        emit Locked(id, pair, msg.sender, amount, unlockAt);
    }

    function getLock(uint256 id) external view returns (Lock memory) {
        return locks[id];
    }

    function withdraw(uint256 id) external nonReentrant {
        Lock memory record = locks[id];
        require(record.owner == msg.sender, "Not lock owner");
        require(record.unlockAt != 0 && block.timestamp >= record.unlockAt, "Lock active");
        delete locks[id];
        IERC20(record.pair).safeTransfer(record.owner, record.amount);
        emit Withdrawn(id);
    }
}

contract GokeToken is ERC20 {
    constructor() ERC20("Goke Token", "GOKE") {
        _mint(msg.sender, 1_000_000_000 ether);
    }
}

contract GokePresale is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public constant USDC = IERC20(0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d);
    IERC20 public constant USDT = IERC20(0x55d398326f99059fF775485246999027B3197955);
    GokeToken public immutable token;
    address public immutable treasury;
    uint256 public constant GAP = 2 days;
    uint256[3] public times; // Opening timestamps; zero until the preceding sellout.
    uint256[3] public caps;
    uint256[3] public sold;

    mapping(address => uint256) public eligibleUntil;
    mapping(uint256 => mapping(address => uint256)) public purchased;
    event EligibilityUpdated(address indexed buyer, uint256 expiry);
    event Purchased(address indexed buyer, uint256 indexed batch, address indexed asset, uint256 paid, uint256 fee, uint256 received);

    // The treasury records a time-limited off-chain review. Zero revokes access.
    function setEligibility(address buyer, uint256 expiry) external {
        require(msg.sender == treasury, "Treasury only");
        require(buyer != address(0) && (expiry == 0 || expiry > block.timestamp), "Invalid eligibility");
        eligibleUntil[buyer] = expiry;
        emit EligibilityUpdated(buyer, expiry);
    }

    /// @param firstStart First opening in UTC Unix seconds.
    /// @param allocations Whole GOKE per batch; stored on chain in base units.
    constructor(address recipient, uint256 firstStart, uint256[3] memory allocations) {
        require(block.chainid == 56, "BSC only");
        require(recipient != address(0) && recipient != address(this) && recipient != address(USDC) && recipient != address(USDT), "Invalid treasury");
        require(firstStart > block.timestamp, "Start must be in future");
        treasury = recipient;
        times[0] = firstStart;
        uint256 reserved;
        for (uint256 i; i < 3; ++i) {
            require(allocations[i] > 0, "Invalid batch");
            caps[i] = allocations[i] * 1 ether;
            reserved += caps[i];
        }
        token = new GokeToken();
        require(recipient != address(token) && reserved <= token.totalSupply(), "Invalid allocation");
        token.transfer(recipient, token.totalSupply() - reserved);
    }

    function activeBatch() public view returns (uint256) {
        for (uint256 i; i < 3; ++i) {
            if (sold[i] < caps[i]) return times[i] != 0 && block.timestamp >= times[i] ? i + 1 : 0;
        }
        return 0;
    }

    function buy(uint256 batch, uint256 payment, address asset) external nonReentrant {
        require(asset == address(USDC) || asset == address(USDT), "Unsupported asset");
        require(batch != 0 && batch == activeBatch(), "Batch closed");
        require(block.timestamp < eligibleUntil[msg.sender], "Eligibility required");
        require(payment > 0 && msg.sender != treasury, "Invalid purchase");
        uint256 amount = payment * 1000; // BSC USDC, USDT and GOKE all have 18 decimals.
        require(amount <= caps[batch-1] - sold[batch-1], "Exceeds remaining batch");
        require(purchased[batch][msg.sender] + amount <= caps[batch-1] / 100, "Wallet limit");
        purchased[batch][msg.sender] += amount;
        sold[batch-1] += amount;
        if (batch < 3 && sold[batch-1] == caps[batch-1]) times[batch] = block.timestamp + GAP;
        // Round up to the smallest payment-token unit so splitting orders cannot avoid fees.
        uint256 fee = (payment * 3 + 99) / 100; // 3% of the subtotal
        IERC20(asset).safeTransferFrom(msg.sender, treasury, payment + fee);
        token.transfer(msg.sender, amount);
        emit Purchased(msg.sender, batch, asset, payment, fee, amount);
    }

}
