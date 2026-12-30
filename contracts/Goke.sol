// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20, IERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract GokeToken is ERC20 {
    constructor() ERC20("Goke Token", "GOKE") {
        _mint(msg.sender, 1_000_000_000 ether);
    }
}

contract GokePresale is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public constant USDC = IERC20(0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d);
    GokeToken public immutable token;
    address public immutable treasury;
    uint256[4] public times;
    uint256[3] public caps;
    uint256[3] public sold;

    mapping(address => uint256) public eligibleUntil;
    mapping(uint256 => mapping(address => uint256)) public purchased;
    event EligibilityUpdated(address indexed buyer, uint256 expiry);
    event Purchased(address indexed buyer, uint256 indexed batch, uint256 paid, uint256 fee, uint256 received);

    // The treasury records a time-limited off-chain review. Zero revokes access.
    function setEligibility(address buyer, uint256 expiry) external {
        require(msg.sender == treasury, "Treasury only");
        require(buyer != address(0) && expiry <= times[3], "Invalid eligibility");
        eligibleUntil[buyer] = expiry;
        emit EligibilityUpdated(buyer, expiry);
    }

    /// @param boundaries UTC Unix seconds: three starts and one exclusive end.
    /// @param allocations Whole GOKE per batch; stored on chain in base units.
    constructor(address recipient, uint256[4] memory boundaries, uint256[3] memory allocations) {
        require(block.chainid == 56, "BSC only");
        require(recipient != address(0) && recipient != address(this) && recipient != address(USDC), "Invalid treasury");
        require(boundaries[0] > block.timestamp, "Start must be in future");
        treasury = recipient;
        times = boundaries;
        uint256 reserved;
        for (uint256 i; i < 3; ++i) {
            require(boundaries[i] < boundaries[i+1] && allocations[i] > 0, "Invalid batch");
            caps[i] = allocations[i] * 1 ether;
            reserved += caps[i];
        }
        token = new GokeToken();
        require(recipient != address(token) && reserved <= token.totalSupply(), "Invalid allocation");
        token.transfer(recipient, token.totalSupply() - reserved);
    }

    function activeBatch() public view returns (uint256) {
        if (block.timestamp < times[0] || block.timestamp >= times[3]) return 0;
        if (block.timestamp < times[1]) return 1;
        return block.timestamp < times[2] ? 2 : 3;
    }

    function buy(uint256 batch, uint256 payment) external nonReentrant {
        require(batch != 0 && batch == activeBatch(), "Batch closed");
        require(block.timestamp < eligibleUntil[msg.sender], "Eligibility required");
        require(payment > 0 && msg.sender != treasury, "Invalid purchase");
        uint256 amount = payment * 1000; // BSC USDC and GOKE both have 18 decimals.
        require(amount <= caps[batch-1] - sold[batch-1], "Exceeds remaining batch");
        require(purchased[batch][msg.sender] + amount <= caps[batch-1] / 100, "Wallet limit");
        purchased[batch][msg.sender] += amount;
        sold[batch-1] += amount;
        // Round up to the smallest USDC unit so splitting orders cannot avoid fees.
        uint256 fee = (payment * 3 + 99) / 100; // 3% of the subtotal
        USDC.safeTransferFrom(msg.sender, treasury, payment + fee);
        token.transfer(msg.sender, amount);
        emit Purchased(msg.sender, batch, payment, fee, amount);
    }

    function releaseUnsold() external nonReentrant {
        require(block.timestamp >= times[3], "Sale not finished");
        token.transfer(treasury, token.balanceOf(address(this)));
    }
}
