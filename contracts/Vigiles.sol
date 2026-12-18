// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/*  VIGILES — the night watch for tokenized stocks (Robinhood Chain)

    NyseClock    the NYSE calendar as code: daylight saving, holidays and half days. No owner.
    VigilesDesk  swap a stock token while NYSE is closed; the gap is settled against the next opening print.
                 Both prices come from Chainlink rounds. Nobody reports, approves or overrides a price.
    WatchHouse   $VIGIL holders stand watch and earn the desk's fees; the rest goes to the Pyre.
    Pyre         can do one thing: buy $VIGIL with USDG and send it to 0x…dEaD.                               */

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function allowance(address, address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

interface IFeed {
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
    function getRoundData(uint80) external view returns (uint80, int256, uint256, uint256, uint80);
    function decimals() external view returns (uint8);
}

interface IStock { function oraclePaused() external view returns (bool); }

library Safe {
    error TokenCallFailed();
    function _call(address t, bytes memory d) private {
        (bool ok, bytes memory r) = t.call(d);
        if (!ok || (r.length != 0 && !abi.decode(r, (bool))) || t.code.length == 0) revert TokenCallFailed();
    }
    /// Like send, but reports failure instead of reverting (a frozen receiver must not block the other side).
    function trySend(address t, address to, uint256 v) internal returns (bool) {
        if (v == 0) return true;
        (bool ok, bytes memory r) = t.call(abi.encodeCall(IERC20.transfer, (to, v)));
        return ok && (r.length == 0 || (r.length >= 32 && abi.decode(r, (bool))));
    }
    function send(address t, address to, uint256 v) internal { if (v != 0) _call(t, abi.encodeCall(IERC20.transfer, (to, v))); }
    function pull(address t, address from, address to, uint256 v) internal { if (v != 0) _call(t, abi.encodeCall(IERC20.transferFrom, (from, to, v))); }
}

abstract contract Guard {
    uint256 private _lock = 1;
    modifier guarded() { require(_lock == 1, "reentrant"); _lock = 2; _; _lock = 1; }
}

// ------------------------------------------------------------------------------------------------ the clock
contract NyseClock {
    uint256 internal constant DAY = 1 days;
    /// 1 = closed all day, 2 = closes at 1:00 PM New York time. Keyed by days since 1970-01-01 (local date).
    mapping(uint256 => uint8) public special;
    uint256 public immutable lastDay;

    constructor(uint256[] memory closedDays, uint256[] memory halfDays, uint256 _lastDay) {
        for (uint256 i; i < closedDays.length; ++i) special[closedDays[i]] = 1;
        for (uint256 i; i < halfDays.length; ++i) special[halfDays[i]] = 2;
        lastDay = _lastDay;
    }

    /// Civil date from days since epoch (Howard Hinnant's algorithm).
    function _civil(uint256 d) internal pure returns (uint256 y, uint256 m, uint256 dd) {
        uint256 z = d + 719468;
        uint256 era = z / 146097;
        uint256 doe = z - era * 146097;
        uint256 yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        uint256 mp = (5 * doy + 2) / 153;
        dd = doy - (153 * mp + 2) / 5 + 1;
        m = mp < 10 ? mp + 3 : mp - 9;
        y = yoe + era * 400 + (m <= 2 ? 1 : 0);
    }

    /// 0 = Sunday … 6 = Saturday
    function weekday(uint256 d) public pure returns (uint256) { return (d + 4) % 7; }

    /// US daylight saving on a given local date (it only ever changes on a Sunday, never a trading day).
    function isDst(uint256 d) public pure returns (bool) {
        (, uint256 m, uint256 dd) = _civil(d);
        if (m > 3 && m < 11) return true;
        if (m < 3 || m > 11) return false;
        uint256 firstSunday = 1 + (7 - weekday(d - (dd - 1))) % 7;
        return m == 3 ? dd >= firstSunday + 7 : dd < firstSunday;
    }

    /// Regular session of a local date as UTC seconds; (0, 0) when NYSE does not trade that day.
    function session(uint256 d) public view returns (uint256 open, uint256 close) {
        uint256 w = weekday(d);
        uint8 s = special[d];
        if (w == 0 || w == 6 || s == 1) return (0, 0);
        uint256 base = d * DAY + (isDst(d) ? 4 hours : 5 hours);
        open = base + 9 hours + 30 minutes;
        close = base + (s == 2 ? 13 hours : 16 hours);
    }

    /// Is the calendar still defined at t (with room for the next open)?
    function covers(uint256 t) public view returns (bool) { return t / DAY + 7 <= lastDay; }

    function isOpen(uint256 t) public view returns (bool) {
        (uint256 o, uint256 c) = session((t - 5 hours) / DAY);
        return o != 0 && t >= o && t < c;
    }

    /// First regular open strictly after t.
    function nextOpen(uint256 t) public view returns (uint256) {
        require(covers(t), "calendar ended");
        uint256 d = (t - 5 hours) / DAY;
        for (uint256 i; i < 8; ++i) {
            (uint256 o,) = session(d + i);
            if (o > t) return o;
        }
        revert("no session");
    }
}

// ------------------------------------------------------------------------------------------------- the desk
contract VigilesDesk is Guard {
    using Safe for address;

    uint256 internal constant BPS = 10_000;
    uint256 public constant MAX_FEE_BPS = 30;
    uint256 public constant CUTOFF = 10 minutes;      // no new fills in the last minutes before the bell
    uint256 public constant REFUND_AFTER = 7 days;    // no opening print by then: either side can take both margins back
    uint256 public constant PRINT_WINDOW = 15 minutes; // no round in this window: the price moved less than the feed's 0.5% step

    address public immutable usdg;
    NyseClock public immutable clock;
    WatchHouse public immutable watch;
    address public owner;
    address public nextOwner;                          // proposed by the owner, takes over by calling acceptOwner()
    uint256 public feeBps = 10;                        // paid by the taker, in USDG
    uint256 public discountStake;                      // $VIGIL on watch that halves the taker fee

    struct Market { address stock; address nightFeed; address openFeed; uint16 collarBps; uint32 maxAge; bool paused; }
    struct Quote { address maker; uint32 market; bool sells; uint16 coverBps; int16 spreadBps; uint40 expiry; uint128 qty; uint128 limitPx; }
    struct Trade {
        address buyer; uint32 market; uint16 coverBps; uint16 collarBps; bool done;
        address seller; uint40 openAt;
        uint128 qty; uint128 margin; uint256 p0; uint256 notional;
    }
    Market[] public markets;
    Quote[] public quotes;
    Trade[] public trades;
    /// opening print per market and session open, 8 decimals; written once from a Chainlink round
    mapping(uint256 => mapping(uint256 => uint256)) public printOf;
    /// USDG that could not be delivered (receiver frozen by the token); withdraw() pays it out later
    mapping(address => uint256) public held;

    event MarketListed(uint256 indexed id, address stock, address nightFeed, address openFeed, uint16 collarBps);
    event MarketPaused(uint256 indexed id, bool paused);
    event Posted(uint256 indexed id, address indexed maker, uint256 indexed market, bool sells, uint256 qty, uint16 coverBps, int16 spreadBps, uint40 expiry);
    event Cancelled(uint256 indexed id);
    event Filled(uint256 indexed tradeId, uint256 indexed quoteId, uint256 indexed market, address buyer, address seller, uint256 qty, uint256 p0, uint256 px, uint256 margin, uint256 fee, uint256 openAt);
    event Print(uint256 indexed market, uint256 indexed openAt, uint80 roundId, uint256 price);
    event Settled(uint256 indexed tradeId, uint256 p1, address payer, address payee, uint256 amount);
    event Refunded(uint256 indexed tradeId);
    event Held(address indexed who, uint256 amount);
    event FeeSet(uint256 feeBps, uint256 discountStake);
    event OwnerProposed(address indexed next);
    event OwnerChanged(address indexed owner);

    modifier onlyOwner() { require(msg.sender == owner, "owner"); _; }

    constructor(address _usdg, NyseClock _clock, WatchHouse _watch) { usdg = _usdg; clock = _clock; watch = _watch; owner = msg.sender; emit OwnerChanged(msg.sender); }

    // The owner lists markets, pauses NEW fills, and sets the fee under a fixed cap. It cannot change a listed
    // market's feeds or collar, touch a trade, move a margin or influence a price.
    function listMarket(address stock, address nightFeed, address openFeed, uint16 collarBps, uint32 maxAge) external onlyOwner returns (uint256 id) {
        require(collarBps > 0 && collarBps <= 2_500 && maxAge >= 1 hours && maxAge <= 2 days, "range");
        require(IFeed(nightFeed).decimals() == 8 && IFeed(openFeed).decimals() == 8, "feed decimals");
        markets.push(Market(stock, nightFeed, openFeed, collarBps, maxAge, false));
        id = markets.length - 1;
        emit MarketListed(id, stock, nightFeed, openFeed, collarBps);
    }
    function pauseMarket(uint256 id, bool p) external onlyOwner { markets[id].paused = p; emit MarketPaused(id, p); }
    function setFee(uint256 bps, uint256 stakeForHalf) external onlyOwner { require(bps <= MAX_FEE_BPS, "cap"); feeBps = bps; discountStake = stakeForHalf; emit FeeSet(bps, stakeForHalf); }
    /// Two steps, so a mistyped address can never take the role: the new owner has to accept it.
    function setOwner(address o) external onlyOwner { nextOwner = o; emit OwnerProposed(o); }
    function acceptOwner() external { require(msg.sender == nextOwner, "not proposed"); owner = msg.sender; nextOwner = address(0); emit OwnerChanged(msg.sender); }

    // ---------------------------------------------------------------- quotes
    /// Tokens stay in the maker's wallet; a fill pulls them through allowances. coverBps: how much of the
    /// overnight gap the two sides settle (0 = none, 10000 = all of it, up to the collar). limitPx (8 decimals,
    /// 0 = none) protects the maker: a sell offer never fills below it, a buy offer never above it.
    function post(uint32 market, bool sells, uint128 qty, uint16 coverBps, int16 spreadBps, uint40 expiry, uint128 limitPx) external returns (uint256 id) {
        require(market < markets.length && qty > 0 && coverBps <= BPS, "params");
        require(spreadBps > -1_000 && spreadBps < 1_000 && expiry > block.timestamp, "params");
        quotes.push(Quote(msg.sender, market, sells, coverBps, spreadBps, expiry, qty, limitPx));
        id = quotes.length - 1;
        emit Posted(id, msg.sender, market, sells, qty, coverBps, spreadBps, expiry);
    }
    function cancel(uint256 id) external { require(quotes[id].maker == msg.sender, "maker"); quotes[id].qty = 0; emit Cancelled(id); }

    /// Night price of one stock token in USD, 8 decimals.
    function nightPrice(uint256 market) public view returns (uint256) {
        Market storage m = markets[market];
        (, int256 a,, uint256 at,) = IFeed(m.nightFeed).latestRoundData();
        require(a > 0 && at <= block.timestamp && block.timestamp - at <= m.maxAge, "stale price");
        _notPaused(m.stock);
        // the two feeds of a stock can differ by a night's move, never by a factor of two: refuse a broken feed
        (, int256 b,,,) = IFeed(m.openFeed).latestRoundData();
        require(b > 0 && a <= 2 * b && b <= 2 * a, "feeds disagree");
        return uint256(a);
    }

    function _notPaused(address stock) internal view { try IStock(stock).oraclePaused() returns (bool p) { require(!p, "oracle paused"); } catch {} }

    /// Everything the two wallets need for a fill. USDG amounts have 6 decimals, stock has 18.
    function preview(uint256 quoteId, uint256 qty, address taker) public view returns (uint256 p0, uint256 px, uint256 cost, uint256 margin, uint256 fee, uint256 openAt) {
        Quote storage q = quotes[quoteId];
        Market storage m = markets[q.market];
        p0 = nightPrice(q.market);
        px = p0 * uint256(int256(BPS) + q.spreadBps) / BPS;
        cost = qty * px / 1e20;
        uint256 notional = qty * p0 / 1e20;
        margin = notional * q.coverBps * m.collarBps / (BPS * BPS);
        fee = notional * feeBps / BPS;
        if (discountStake != 0 && watch.onWatch(taker) >= discountStake) fee /= 2;
        openAt = clock.nextOpen(block.timestamp);
    }

    /// limitPx (8 decimals) is the worst price the taker accepts.
    function fill(uint256 quoteId, uint128 qty, uint256 limitPx) external guarded returns (uint256 tradeId) {
        Quote storage q = quotes[quoteId];
        Market storage m = markets[q.market];
        require(!m.paused, "market paused");
        require(block.timestamp < q.expiry && qty > 0 && qty <= q.qty, "quote");
        require(msg.sender != q.maker, "own quote");
        require(!clock.isOpen(block.timestamp), "NYSE is open");
        (uint256 p0, uint256 px, uint256 cost, uint256 margin, uint256 fee, uint256 openAt) = preview(quoteId, qty, msg.sender);
        require(openAt - block.timestamp >= CUTOFF, "too close to the bell");
        require(cost > 0, "dust");
        require(q.sells ? px <= limitPx : px >= limitPx, "price moved");
        require(_makerOk(q, px), "maker limit");
        q.qty -= qty;

        (address buyer, address seller) = q.sells ? (msg.sender, q.maker) : (q.maker, msg.sender);
        trades.push(Trade(buyer, q.market, q.coverBps, m.collarBps, margin == 0, seller, uint40(openAt), qty, uint128(margin), p0, uint256(qty) * p0 / 1e20));
        tradeId = trades.length - 1;

        m.stock.pull(seller, buyer, qty);
        usdg.pull(buyer, seller, cost);
        usdg.pull(buyer, address(this), margin);
        usdg.pull(seller, address(this), margin);
        if (fee > 0) { usdg.pull(msg.sender, address(watch), fee); try watch.sync() {} catch {} }
        emit Filled(tradeId, quoteId, q.market, buyer, seller, qty, p0, px, margin, fee, openAt);
    }

    function _makerOk(Quote storage q, uint256 px) internal view returns (bool) { return q.limitPx == 0 || (q.sells ? px >= q.limitPx : px <= q.limitPx); }

    // ---------------------------------------------------------------- the opening print
    /// roundId is the first Chainlink round at or after the bell, proven by the round before it. The feed writes a
    /// round when the price moves 0.5%. If none comes within PRINT_WINDOW the price has not left that band, so the
    /// round before the bell is the opening print (roundId may then be the next round, not written yet).
    /// Only rounds of the feed's current aggregator count: one bell can never have two valid prints.
    function isFirstPrint(uint256 market, uint256 openAt, uint80 roundId) public view returns (bool ok, uint256 price) {
        IFeed f = IFeed(markets[market].openFeed);
        (uint80 last,,,,) = f.latestRoundData();
        if (roundId >> 64 != last >> 64 || uint64(roundId) < 2 || roundId > last + 1 || block.timestamp < openAt) return (false, 0);
        (, int256 b,, uint256 prev,) = f.getRoundData(roundId - 1);
        if (prev == 0 || prev >= openAt) return (false, 0);
        int256 a;
        uint256 at;
        if (roundId <= last) {
            (, a,, at,) = f.getRoundData(roundId);
            if (a <= 0 || at < openAt || at > block.timestamp) return (false, 0);
            if (at <= openAt + PRINT_WINDOW) return (true, uint256(a));
        } else if (block.timestamp <= openAt + PRINT_WINDOW + 5 minutes) return (false, 0);
        if (b > 0 && prev + 25 hours >= openAt) return (true, uint256(b));
        return (at != 0 && at <= openAt + 1 days, uint256(a));
    }

    /// Anyone can bring the print to the desk; the contract checks it and stores it once.
    function strike(uint256 market, uint256 openAt, uint80 roundId) public returns (uint256 price) {
        price = printOf[market][openAt];
        if (price != 0) return price;
        _notPaused(markets[market].stock);
        bool ok;
        (ok, price) = isFirstPrint(market, openAt, roundId);
        require(ok, "not the opening print");
        printOf[market][openAt] = price;
        emit Print(market, openAt, roundId, price);
    }

    /// Positive: the buyer owes the seller (opened higher). Never larger than the margin either side posted.
    function correction(uint256 tradeId, uint256 p1) public view returns (int256) {
        Trade storage t = trades[tradeId];
        int256 move = (int256(p1) - int256(t.p0)) * 1e6 / int256(t.p0);
        int256 cap = int256(uint256(t.collarBps)) * 100;
        if (move > cap) move = cap;
        if (move < -cap) move = -cap;
        int256 c = int256(t.notional) * int256(uint256(t.coverBps)) * move / 1e10;
        int256 mg = int256(uint256(t.margin));
        return c > mg ? mg : (c < -mg ? -mg : c);
    }

    function settle(uint256 tradeId, uint80 roundId) external guarded {
        Trade storage t = trades[tradeId];
        require(!t.done, "done");
        uint256 p1 = strike(t.market, t.openAt, roundId);
        t.done = true;
        int256 c = correction(tradeId, p1);
        (address payer, address payee) = c >= 0 ? (t.buyer, t.seller) : (t.seller, t.buyer);
        uint256 amt = uint256(c >= 0 ? c : -c);
        _pay(payee, t.margin + amt);
        _pay(payer, t.margin - amt);
        emit Settled(tradeId, p1, payer, payee, amt);
    }

    /// Safety exit: the bell was REFUND_AFTER ago and nobody brought a print (settle works until this is used).
    /// For the first 14 days only the two sides can call it.
    function refund(uint256 tradeId) external guarded {
        Trade storage t = trades[tradeId];
        require(!t.done, "done");
        require(block.timestamp > uint256(t.openAt) + REFUND_AFTER && printOf[t.market][t.openAt] == 0, "not refundable");
        require(msg.sender == t.buyer || msg.sender == t.seller || block.timestamp > uint256(t.openAt) + 14 days, "not yours");
        t.done = true;
        _pay(t.buyer, t.margin);
        _pay(t.seller, t.margin);
        emit Refunded(tradeId);
    }

    function _pay(address to, uint256 v) internal { if (!usdg.trySend(to, v)) { held[to] += v; emit Held(to, v); } }
    function withdraw() external guarded { uint256 v = held[msg.sender]; held[msg.sender] = 0; usdg.send(msg.sender, v); }

    // ---------------------------------------------------------------- reading
    /// Quantity of a quote that would really go through right now (expiry, balances and allowances of the maker).
    function fillable(uint256 id) public view returns (uint256 qty) {
        Quote storage q = quotes[id];
        Market storage m = markets[q.market];
        qty = q.qty;
        if (qty == 0 || block.timestamp >= q.expiry || m.paused) return 0;
        uint256 cash = _min(IERC20(usdg).balanceOf(q.maker), IERC20(usdg).allowance(q.maker, address(this)));
        (, int256 a,,,) = IFeed(m.nightFeed).latestRoundData();
        if (a <= 0 || !_makerOk(q, uint256(a) * uint256(int256(BPS) + q.spreadBps) / BPS)) return 0;
        uint256 marginPer = uint256(a) * q.coverBps * m.collarBps / (BPS * BPS);
        uint256 cashPer = q.sells ? marginPer : marginPer + uint256(a) * uint256(int256(BPS) + q.spreadBps) / BPS;
        if (cashPer != 0) qty = _min(qty, cash * 1e20 / cashPer);
        if (q.sells) qty = _min(qty, _min(IERC20(m.stock).balanceOf(q.maker), IERC20(m.stock).allowance(q.maker, address(this))));
    }
    function _min(uint256 a, uint256 b) internal pure returns (uint256) { return a < b ? a : b; }
    function counts() external view returns (uint256, uint256, uint256) { return (markets.length, quotes.length, trades.length); }
}

// ------------------------------------------------------------------------------------------- the watch house
interface IPonsFactory {
    struct L { address token; address curve; address deployer; address creatorFeeRecipient; address pairToken; uint256 graduationThreshold; uint24 poolFee; int24 tickSpacing; uint16 creatorTaxBps; bool buybackEnabled; uint8 phase; uint256 sweptQuote; uint256 sweptTokens; uint256 sweptAt; bool exists; }
    function getLaunchedToken(address) external view returns (L memory);
    function hookOf(address) external view returns (address);
}

/// Desk fees land here, and any USDG somebody sends on purpose. WATCH_BPS of every dollar goes to the holders standing
/// watch, the rest to the Pyre. Creator fees of the token do NOT come here: they go to the founder's wallet.
/// You can join at any hour, for at least 12 hours and a bell. You can only leave while NYSE is open: a watchman does
/// not walk off at night.
contract WatchHouse is Guard {
    using Safe for address;

    uint256 public constant WATCH_BPS = 7_000;
    address public immutable usdg;
    NyseClock public immutable clock;
    IPonsFactory public immutable factory;
    Pyre public immutable pyre;
    address public immutable founder;
    address public vigil;

    uint256 public totalOnWatch;
    uint256 public perToken;                   // accumulated USDG per $VIGIL on watch, scaled 1e30
    uint256 public accounted;                  // USDG already promised to watchmen
    uint256 public paidToWatch;
    uint256 public sentToPyre;
    mapping(address => uint256) public onWatch;
    mapping(address => uint256) public until;  // everyone stands at least one night: earliest time to leave
    mapping(address => uint256) internal _seen;
    mapping(address => uint256) internal _owed;

    event TokenSet(address vigil);
    event Joined(address indexed who, uint256 amount);
    event Left(address indexed who, uint256 amount);
    event Paid(address indexed who, uint256 usdg);
    event Shared(uint256 toWatch, uint256 toPyre);

    constructor(address _usdg, NyseClock _clock, IPonsFactory _factory) {
        usdg = _usdg; clock = _clock; factory = _factory; founder = msg.sender;
        pyre = new Pyre(_usdg, msg.sender);
    }

    /// Once, by the founder, and only for a Pons token the founder's own wallet launched with an ETH pair.
    /// Creator fees of that launch go to the founder, not to this contract.
    function setToken(address t) external {
        require(msg.sender == founder && vigil == address(0), "set");
        IPonsFactory.L memory l = factory.getLaunchedToken(t);
        require(l.exists && l.deployer == founder && l.pairToken == address(0), "launch");
        vigil = t;
        pyre.setPool(t, l.poolFee, l.tickSpacing, factory.hookOf(t));
        emit TokenSet(t);
    }

    /// The keeper starts as the founder's wallet. It can only choose when the Pyre burns.
    function setKeeper(address k) external { require(msg.sender == founder, "founder"); pyre.setKeeper(k); }

    /// Called by the desk after each fee.
    function sync() external guarded { _share(); }

    function _share() internal {
        uint256 bal = IERC20(usdg).balanceOf(address(this));
        if (bal <= accounted) return;
        uint256 fresh = bal - accounted;
        uint256 w = totalOnWatch == 0 ? 0 : fresh * WATCH_BPS / 10_000;
        uint256 p = fresh - w;
        if (!usdg.trySend(address(pyre), p)) return;   // USDG paused or the Pyre frozen: share later, never block leave()
        sentToPyre += p;
        if (w != 0) { perToken += w * 1e30 / totalOnWatch; accounted += w; paidToWatch += w; }
        emit Shared(w, p);
    }

    function earned(address a) public view returns (uint256) { return _owed[a] + onWatch[a] * (perToken - _seen[a]) / 1e30; }
    function _settle(address a) internal { _owed[a] = earned(a); _seen[a] = perToken; }

    function join(uint256 amount) external guarded {
        require(vigil != address(0) && amount > 0, "amount");
        _share();                             // fees earned before you came belong to those already standing
        _settle(msg.sender);
        if (clock.covers(block.timestamp)) until[msg.sender] = clock.nextOpen(block.timestamp + 12 hours);
        onWatch[msg.sender] += amount; totalOnWatch += amount;
        vigil.pull(msg.sender, address(this), amount);
        emit Joined(msg.sender, amount);
    }

    function canLeave() public view returns (bool) { return clock.isOpen(block.timestamp) || !clock.covers(block.timestamp); }

    function leave(uint256 amount) external guarded {
        require(canLeave() && block.timestamp >= until[msg.sender], "the watch ends at the opening bell");
        _share();
        _settle(msg.sender);
        onWatch[msg.sender] -= amount; totalOnWatch -= amount;
        vigil.send(msg.sender, amount);
        emit Left(msg.sender, amount);
    }

    function claim() external guarded returns (uint256 v) {
        _share();
        _settle(msg.sender);
        v = _owed[msg.sender];
        _owed[msg.sender] = 0; accounted -= v;
        usdg.send(msg.sender, v);
        emit Paid(msg.sender, v);
    }
}

// --------------------------------------------------------------------------------------------------- the pyre
struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }
struct SwapParams { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }
interface IPoolManager {
    function unlock(bytes calldata) external returns (bytes memory);
    function swap(PoolKey memory, SwapParams memory, bytes calldata) external returns (int256);
    function sync(address) external;
    function settle() external payable returns (uint256);
    function take(address, address, uint256) external;
}

/// Holds USDG from desk fees and has one exit: swap it to ETH, buy $VIGIL on its own Uniswap v4 pool and send it to
/// 0x…dEaD, all in one transaction. The keeper picks the moment and the minimum received, at most $1,000 an hour.
/// If it is silent for 7 days, anyone can light $100 (or whatever is left).
/// offer() lets anyone pay for a buyback with their own ETH.
contract Pyre is Guard {
    using Safe for address;
    IPoolManager public constant MANAGER = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    address public immutable usdg;
    address public immutable house;
    address public keeper;
    PoolKey public key;
    address public vigil;
    uint256 public lastLit;
    uint256 public burned;
    uint256 public spent;                      // USDG burned by light()
    uint256 public offered;                    // ETH burned by offer()

    event Lit(uint256 usdg, uint256 burned);
    event Offered(address indexed from, uint256 eth_, uint256 burned);
    event KeeperSet(address indexed keeper);

    constructor(address _usdg, address _keeper) { usdg = _usdg; keeper = _keeper; house = msg.sender; lastLit = block.timestamp; }

    function setPool(address t, uint24 fee, int24 spacing, address hook) external {
        require(msg.sender == house && vigil == address(0), "house");
        vigil = t; lastLit = block.timestamp;
        key = PoolKey(address(0), t, fee, spacing, hook);
    }

    function setKeeper(address k) external { require(msg.sender == house, "house"); keeper = k; emit KeeperSet(k); }

    function light(uint128 amount, uint256 minBurn) external guarded returns (uint256 out) {
        if (msg.sender == keeper) require(amount <= 1_000e6 && block.timestamp >= lastLit + 1 hours, "too much too soon");
        else {
            uint256 bal = IERC20(usdg).balanceOf(address(this));
            require(block.timestamp > lastLit + 7 days && amount == (bal < 100e6 ? bal : 100e6), "keeper");
        }
        lastLit = block.timestamp;
        out = _burn(amount, true, minBurn);
        spent += amount;
        emit Lit(amount, out);
    }

    /// Buyback with the caller's own ETH. All $VIGIL bought goes to 0x…dEaD in this transaction.
    function offer(uint256 minBurn) external payable guarded returns (uint256 out) {
        out = _burn(msg.value, false, minBurn);
        offered += msg.value;
        emit Offered(msg.sender, msg.value, out);
    }

    function _burn(uint256 amount, bool fromUsdg, uint256 minBurn) internal returns (uint256 out) {
        require(vigil != address(0) && amount > 0 && amount < 2 ** 127 && minBurn > 0, "params");
        out = abi.decode(MANAGER.unlock(abi.encode(amount, fromUsdg)), (uint256));
        require(out >= minBurn, "too little burned");
        burned += out;
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(MANAGER), "manager");
        (uint256 amount, bool fromUsdg) = abi.decode(data, (uint256, bool));
        uint256 eth_ = amount;
        if (fromUsdg) {                        // the 0.01% ETH/USDG pool, the deepest one on this chain
            eth_ = _swap(PoolKey(address(0), usdg, 100, 1, address(0)), false, amount);
            MANAGER.sync(usdg);
            usdg.send(address(MANAGER), amount);
            MANAGER.settle();
        }
        uint256 out = _swap(key, true, eth_);
        if (!fromUsdg) MANAGER.settle{value: eth_}();
        MANAGER.take(vigil, DEAD, out);
        return abi.encode(out);
    }

    function _swap(PoolKey memory k, bool zeroForOne, uint256 amount) private returns (uint256) {
        int256 d = MANAGER.swap(k, SwapParams(zeroForOne, -int256(amount), zeroForOne ? 4295128740 : 1461446703485210103287273052203988822378723970341), "");
        (int128 paid, int128 got) = zeroForOne ? (int128(d >> 128), int128(d)) : (int128(d), int128(d >> 128));
        require(paid < 0 && got > 0 && uint256(uint128(-paid)) == amount, "swap");   // all of it or nothing
        return uint256(uint128(got));
    }
}
