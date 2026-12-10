// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title Mopao Staking
/// @notice Stake MOPAO, earn MOPAO. Rewards come only from the reward vault the owner fills.
/// @dev The monthly budget limits how fast the vault empties, and the APR cap limits what a stake
///      can earn: 5% flexible, 8% for 30 days, 12% for 90 days, 18% for 180 days.
///      The owner can never move staked tokens or rewards that are already earned.
contract MopaoStaking {
    struct Position {
        address user;
        uint32 lockDays;
        uint64 unlockAt;
        uint256 amount;
        uint256 weight;
        uint256 paidPerWeight;
        uint256 unclaimed;
    }

    uint256 private constant PRECISION = 1e27;
    uint256 private constant BASE_APR_BPS = 500;

    IERC20 public immutable token;
    address public owner;
    bool public stakingOpen = true;

    uint256 public totalStaked;
    uint256 public totalWeight;
    uint256 public rewardVault;
    uint256 public rewardPerSecond;
    uint256 public rewardPerWeight;
    uint256 public lastUpdate;
    uint256 public positionCount;

    mapping(uint256 => Position) public positions;
    mapping(address => uint256[]) private userPositions;

    uint256 private locked = 1;

    event Stake(address indexed user, uint256 indexed id, uint256 amount, uint256 lockDays);
    event Unstake(address indexed user, uint256 indexed id, uint256 amount);
    event Claim(address indexed user, uint256 indexed id, uint256 reward);
    event LockEnded(uint256 indexed id);
    event RewardsAdded(uint256 amount);
    event RewardsRemoved(uint256 amount);
    event MonthlyBudgetSet(uint256 amount);
    event StakingOpenSet(bool open);
    event OwnershipTransferred(address indexed from, address indexed to);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    modifier nonReentrant() {
        require(locked == 1, "reentrancy");
        locked = 2;
        _;
        locked = 1;
    }

    constructor(address token_) {
        require(token_ != address(0), "no token");
        token = IERC20(token_);
        owner = msg.sender;
        lastUpdate = block.timestamp;
        emit OwnershipTransferred(address(0), msg.sender);
    }

    // ---------- Users ----------

    /// @param lockDays 0 (flexible), 30, 90 or 180.
    function stake(uint256 amount, uint32 lockDays) external nonReentrant returns (uint256 id) {
        require(stakingOpen, "staking closed");
        uint256 multiplier = _multiplier(lockDays);
        _update();
        uint256 received = _pull(amount);
        uint256 weight = received * multiplier / 1000;

        id = ++positionCount;
        positions[id] = Position({
            user: msg.sender,
            lockDays: lockDays,
            unlockAt: uint64(block.timestamp + uint256(lockDays) * 1 days),
            amount: received,
            weight: weight,
            paidPerWeight: rewardPerWeight,
            unclaimed: 0
        });
        userPositions[msg.sender].push(id);
        totalStaked += received;
        totalWeight += weight;
        emit Stake(msg.sender, id, received, lockDays);
    }

    /// @notice Take back some or all of a stake, together with its rewards.
    function unstake(uint256 id, uint256 amount) external nonReentrant {
        Position storage p = positions[id];
        require(p.user == msg.sender, "not your stake");
        require(block.timestamp >= p.unlockAt, "still locked");
        require(amount > 0 && amount <= p.amount, "bad amount");
        _update();
        _settle(p);

        uint256 left = p.amount - amount;
        uint256 weight = left * _multiplier(p.lockDays) / 1000;
        totalStaked -= amount;
        totalWeight = totalWeight - p.weight + weight;
        p.amount = left;
        p.weight = weight;

        uint256 reward = p.unclaimed;
        p.unclaimed = 0;
        emit Unstake(msg.sender, id, amount);
        if (reward > 0) emit Claim(msg.sender, id, reward);
        _send(msg.sender, amount + reward);
    }

    /// @notice Take the rewards earned so far. Works while the stake is still locked.
    function claim(uint256 id) external nonReentrant {
        Position storage p = positions[id];
        require(p.user == msg.sender, "not your stake");
        _update();
        _settle(p);
        uint256 reward = p.unclaimed;
        require(reward > 0, "nothing to claim");
        p.unclaimed = 0;
        emit Claim(msg.sender, id, reward);
        _send(msg.sender, reward);
    }

    /// @notice Once a lock is over, anyone can move that stake back to the flexible rate.
    function endLock(uint256 id) external {
        Position storage p = positions[id];
        require(p.lockDays > 0 && block.timestamp >= p.unlockAt, "still locked");
        _update();
        _settle(p);
        totalWeight = totalWeight - p.weight + p.amount;
        p.weight = p.amount;
        p.lockDays = 0;
        emit LockEnded(id);
    }

    function earned(uint256 id) public view returns (uint256) {
        Position storage p = positions[id];
        uint256 perWeight = rewardPerWeight;
        if (totalWeight > 0) perWeight += _emission() * PRECISION / totalWeight;
        return p.unclaimed + p.weight * (perWeight - p.paidPerWeight) / PRECISION;
    }

    function positionsOf(address user) external view returns (uint256[] memory) {
        return userPositions[user];
    }

    // ---------- Owner ----------

    function addRewards(uint256 amount) external onlyOwner nonReentrant {
        _update();
        uint256 received = _pull(amount);
        rewardVault += received;
        emit RewardsAdded(received);
    }

    /// @notice Only rewards nobody has earned yet can be taken back.
    function removeRewards(uint256 amount) external onlyOwner nonReentrant {
        _update();
        require(amount <= rewardVault, "too much");
        rewardVault -= amount;
        emit RewardsRemoved(amount);
        _send(owner, amount);
    }

    /// @param amount The most that can be paid out in 30 days.
    function setMonthlyBudget(uint256 amount) external onlyOwner {
        _update();
        rewardPerSecond = amount / 30 days;
        emit MonthlyBudgetSet(amount);
    }

    /// @notice Stops new stakes. Claim and unstake always keep working.
    function setStakingOpen(bool open) external onlyOwner {
        stakingOpen = open;
        emit StakingOpenSet(open);
    }

    function transferOwnership(address to) external onlyOwner {
        require(to != address(0), "no owner");
        emit OwnershipTransferred(owner, to);
        owner = to;
    }

    // ---------- Internal ----------

    function _multiplier(uint32 lockDays) private pure returns (uint256) {
        if (lockDays == 0) return 1000;
        if (lockDays == 30) return 1600;
        if (lockDays == 90) return 2400;
        if (lockDays == 180) return 3600;
        revert("bad term");
    }

    /// @dev What the vault owes since the last update: the smallest of budget, APR cap and vault.
    function _emission() private view returns (uint256 amount) {
        if (totalWeight == 0) return 0;
        uint256 elapsed = block.timestamp - lastUpdate;
        amount = elapsed * rewardPerSecond;
        uint256 cap = totalWeight * BASE_APR_BPS * elapsed / (10000 * 365 days);
        if (cap < amount) amount = cap;
        if (rewardVault < amount) amount = rewardVault;
    }

    function _update() private {
        uint256 amount = _emission();
        if (amount > 0) {
            rewardVault -= amount;
            rewardPerWeight += amount * PRECISION / totalWeight;
        }
        lastUpdate = block.timestamp;
    }

    function _settle(Position storage p) private {
        p.unclaimed += p.weight * (rewardPerWeight - p.paidPerWeight) / PRECISION;
        p.paidPerWeight = rewardPerWeight;
    }

    /// @dev Counts what actually arrived, in case the token ever takes a transfer fee.
    function _pull(uint256 amount) private returns (uint256 received) {
        require(amount > 0, "bad amount");
        uint256 before = token.balanceOf(address(this));
        require(token.transferFrom(msg.sender, address(this), amount), "transfer failed");
        received = token.balanceOf(address(this)) - before;
    }

    function _send(address to, uint256 amount) private {
        require(token.transfer(to, amount), "transfer failed");
    }
}
