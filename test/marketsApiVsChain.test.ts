import { appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import * as path from "node:path";
import { assert } from "chai";
import { ethers } from "ethers";
import { LLAMMAS } from "../src/constants/llammas.js";
import { LEND_MARKET_ID_PREFIX, MAINNET_V2_API_BLACKLIST } from "../src/lendMarkets/fetch/fetchLendMarkets.js";
import { getLendMarketByData } from "../src/lendMarkets/lendMarketConstructor.js";
import { getMintMarketByData } from "../src/mintMarkets/mintMarketConstructor.js";
import { Llamalend } from "../src/llamalend.js";
import { getLendMarket, type LendMarketTemplate } from "../src/lendMarkets/index.js";
import { getMintMarket, type MintMarketTemplate } from "../src/mintMarkets/index.js";

/**
 * Compares markets fetched via the Curve API against markets fetched directly
 * from the blockchain, for both mint markets (crvUSD, mainnet only) and lend
 * markets (LlamaLend one-way markets, mainnet + Optimism).
 *
 * Each comparison uses two independent `Llamalend` instances (one per
 * data source) so that market objects are never cached/reused across fetches -
 * this guarantees we are really comparing two independently fetched datasets.
 */

const ETH_RPC_URL = process.env.ETH_RPC_URL || "https://ethereum-rpc.publicnode.com";
const OP_RPC_URL = process.env.OP_RPC_URL || "https://optimism-rpc.publicnode.com";

const failedRpcs = new Map<string, Error>();

async function createInstance(url: string): Promise<Llamalend> {
    const previousFailure = failedRpcs.get(url);
    if (previousFailure) throw previousFailure;

    const instance = new Llamalend();
    try {
        await instance.init("JsonRpc", { url }, { gasPrice: 0 });
    } catch (error) {
        instance.provider?.destroy();
        const name = url === ETH_RPC_URL ? "ETH_RPC_URL" : "OP_RPC_URL";
        const status = ethers.isError(error, "SERVER_ERROR") ? error.response?.statusCode : undefined;
        const code = error instanceof Error && "code" in error ? error.code : undefined;
        if (!status && !code) throw error;
        const reason = status ? `HTTP ${status}` : code;
        const failure = new Error(`Failed to initialize ${name} (${reason}). Check the RPC endpoint.`);
        failedRpcs.set(url, failure);
        throw failure;
    }
    return instance;
}

const toLower = (address: string): string => address.toLowerCase();

type CoinSnapshot = {
    address: string;
    symbol: string;
    decimals: number;
};

const snapshotCoin = (coin: { address: string; symbol: string; decimals: number }): CoinSnapshot => ({
    address: toLower(coin.address),
    symbol: coin.symbol,
    decimals: coin.decimals,
});

type LendMarketSnapshot = {
    leverageZap: string;
    version: "v1" | "v2";
    addresses: {
        amm: string;
        controller: string;
        borrowed_token: string;
        collateral_token: string;
        monetary_policy: string;
        vault: string;
        // gauge: string; // see note below - excluded from comparison
    };
    borrowed_token: CoinSnapshot;
    collateral_token: CoinSnapshot;
};

// Fields intentionally excluded from this snapshot because the two data
// sources use different (but each internally valid) conventions for them:
// - `market.name`: the API returns a human-friendly display name (e.g. "Borrow
//   crvUSD (wstETH collateral)"), while the on-chain factory stores an internal
//   slug (e.g. "wsteth-long"). Checked separately below for non-emptiness only.
// - Coin `.name` (inside `borrowed_token`/`collateral_token`): the API-backed
//   fetcher fills it with the token symbol, while the on-chain fetcher reads the
//   real ERC20 `name()`.
// - `addresses.gauge`: known data gap in the prices.curve.finance API - some
//   markets that do have a gauge deployed on-chain are returned with
//   `gauge_address: null` by the API (e.g. zkBTC-long on mainnet), so the
//   API-backed fetcher falls back to the zero address while the on-chain
//   fetcher reports the real gauge. This is an upstream API data issue, not a
//   bug in this library, so it's excluded here rather than failing the suite.
function snapshotLendMarket(market: LendMarketTemplate<"v1"> | LendMarketTemplate<"v2">): LendMarketSnapshot {
    return {
        leverageZap: market.getZapAddress(),
        version: market.version,
        addresses: {
            amm: toLower(market.addresses.amm),
            controller: toLower(market.addresses.controller),
            borrowed_token: toLower(market.addresses.borrowed_token),
            collateral_token: toLower(market.addresses.collateral_token),
            monetary_policy: toLower(market.addresses.monetary_policy),
            vault: toLower(market.addresses.vault),
            // gauge: toLower(market.addresses.gauge), // see note above
        },
        borrowed_token: snapshotCoin(market.borrowed_token),
        collateral_token: snapshotCoin(market.collateral_token),
    };
}

function collectLendSnapshots(instance: Llamalend): Map<string, LendMarketSnapshot> {
    const snapshots = new Map<string, LendMarketSnapshot>();
    for (const id of instance.getLendMarketList()) {
        const data = instance.constants.ONE_WAY_MARKETS[id] ?? instance.constants.ONE_WAY_MARKETS_V2[id];
        const controller = ethers.getAddress(data.addresses.controller.toLowerCase());
        const market = getLendMarket.call(instance, controller);
        assert.strictEqual(market.id, id);
        assert.strictEqual(getLendMarket.call(instance, id), market, id);
        assert.strictEqual(getLendMarket.call(instance, controller.toLowerCase()), market, id);
        snapshots.set(toLower(market.addresses.vault), snapshotLendMarket(market));
    }
    return snapshots;
}

function collectLendNames(instance: Llamalend): Map<string, string> {
    const names = new Map<string, string>();
    for (const id of instance.getLendMarketList()) {
        const market = getLendMarket.call(instance, id);
        names.set(toLower(market.addresses.vault), market.name);
    }
    return names;
}

function collectLendIds(instance: Llamalend): Map<string, string> {
    const ids = new Map<string, string>();
    for (const id of instance.getLendMarketList()) {
        const market = getLendMarket.call(instance, id);
        ids.set(toLower(market.addresses.vault), id);
    }
    return ids;
}

type MintMarketSnapshot = {
    index?: number;
    leverageZap: string;
    amm: string;
    controller: string;
    monetaryPolicy: string;
    collateral: string;
    collateralSymbol: string;
    collateralDecimals: number;
    A: number;
};

function snapshotMintMarket(market: MintMarketTemplate): MintMarketSnapshot {
    return {
        index: market.index,
        leverageZap: market.getZapAddress(),
        amm: toLower(market.address),
        controller: toLower(market.controller),
        monetaryPolicy: toLower(market.monetaryPolicy),
        collateral: toLower(market.collateral),
        collateralSymbol: market.collateralSymbol,
        collateralDecimals: market.collateralDecimals,
        A: market.A,
    };
}

function collectMintSnapshots(instance: Llamalend): Map<string, MintMarketSnapshot> {
    const snapshots = new Map<string, MintMarketSnapshot>();
    for (const id of instance.getMintMarketList()) {
        const data = instance.constants.LLAMMAS[id];
        const controller = ethers.getAddress(data.controller_address.toLowerCase());
        const market = getMintMarket.call(instance, controller);
        assert.strictEqual(market.id, id);
        assert.strictEqual(getMintMarket.call(instance, id), market, id);
        assert.strictEqual(getMintMarket.call(instance, controller.toLowerCase()), market, id);
        snapshots.set(toLower(market.controller), snapshotMintMarket(market));
    }
    return snapshots;
}

// Mint market ids are derived from the collateral symbol (e.g. "wsteth"), not
// from list position, so they're more stable than lend market ids - but this
// still deserves an explicit check (see `assertSameIdForSameMarket`).
function collectMintIds(instance: Llamalend): Map<string, string> {
    const ids = new Map<string, string>();
    for (const id of instance.getMintMarketList()) {
        const market = getMintMarket.call(instance, id);
        ids.set(toLower(market.controller), id);
    }
    return ids;
}

// Returns the number of markets that were actually compared, so callers can
// surface it (in the console and/or in the test title).
//
// Note on coverage direction: this only asserts API markets ⊆ on-chain markets
// (every market the API knows about must exist and match on-chain), not the
// reverse. A brand-new on-chain market that the API hasn't indexed yet is a
// normal, transient state (API indexing lag) and should not fail the suite.
// Such markets are still surfaced (non-fatally) via `warnAboutChainOnlyMarkets`
// below, so they are never silently invisible.
function assertMatchingMarketSets<T>(
    apiSnapshots: Map<string, T>,
    chainSnapshots: Map<string, T>,
    label: string
): number {
    assert.isAbove(apiSnapshots.size, 0, `API returned no ${label}`);
    assert.isAbove(chainSnapshots.size, 0, `Blockchain returned no ${label}`);

    for (const key of apiSnapshots.keys()) {
        assert.isTrue(chainSnapshots.has(key), `${label}: market ${key} from API was not found on-chain`);
    }

    for (const [key, apiSnapshot] of apiSnapshots) {
        assert.deepEqual(apiSnapshot, chainSnapshots.get(key), `${label}: mismatch for market ${key}`);
    }

    return apiSnapshots.size;
}

// Verifies that the same underlying market (identified by its stable key -
// vault or controller address) is assigned the *same* `id` regardless of
// whether it was fetched via the API or the blockchain. `id` is a derived,
// source-local identifier (see `collectLendIds`/`collectMintIds`), so this is
// the only way to catch a real ordering mismatch between the two sources -
// which would otherwise let `getLendMarket('one-way-market-3')` silently
// resolve to two different markets depending on how the app fetched data.
function assertSameIdForSameMarket(
    apiIds: Map<string, string>,
    chainIds: Map<string, string>,
    label: string
): void {
    const mismatches: string[] = [];
    for (const [key, apiId] of apiIds) {
        const chainId = chainIds.get(key);
        if (chainId !== apiId) {
            mismatches.push(`${key}: API=${apiId}, on-chain=${chainId ?? "missing"}`);
        }
    }
    assert.isEmpty(mismatches, `${label}: ${mismatches.length} market ID mismatch(es)\n${mismatches.join("\n")}`);
}

// Non-fatal: reports on-chain markets that the API doesn't know about yet, so
// an API indexing lag is visible in the test output instead of being silently
// skipped by the one-directional check in `assertMatchingMarketSets`.
function warnAboutChainOnlyMarkets<T>(
    apiSnapshots: Map<string, T>,
    chainSnapshots: Map<string, T>,
    label: string
): void {
    const chainOnly = [...chainSnapshots.keys()].filter((key) => !apiSnapshots.has(key));
    if (chainOnly.length > 0) {
        console.log(
            `      !! [${label}] ${chainOnly.length} market(s) exist on-chain but are not returned by the API: ${chainOnly.join(", ")}`
        );
    }
}

type SummaryRow = {
    label: string;
    api?: number;
    chain?: number;
    knownMissing?: number;
    passed: number;
    failed: boolean;
};

const summary: SummaryRow[] = [];

function trackDataset(label: string): SummaryRow {
    const row: SummaryRow = { label, passed: 0, failed: false };
    before(function () {
        summary.push(row);
    });
    afterEach(function () {
        if (this.currentTest?.state === "passed") row.passed++;
        else row.failed = true;
    });
    return row;
}

function summaryCells(row: SummaryRow): string[] {
    const status = row.failed || !row.passed ? "✘" :
        row.api !== undefined && row.api + (row.knownMissing ?? 0) !== row.chain ? "⚠ Chain only" :
        row.knownMissing ? `✔ ${row.knownMissing} blacklisted` : "✔";
    return [row.label, row.api?.toString() ?? "—", row.chain?.toString() ?? "—", status];
}

function printConsoleSummary(): void {
    const header = ["Dataset", "API", "On-chain", "Status"];
    const align: Array<"l" | "r" | "c"> = ["l", "r", "r", "c"];
    const rows = summary.map(summaryCells);
    const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));

    const pad = (s: string, w: number, a: "l" | "r" | "c"): string => {
        const gap = w - s.length;
        if (a === "r") return " ".repeat(gap) + s;
        if (a === "c") return " ".repeat(Math.floor(gap / 2)) + s + " ".repeat(gap - Math.floor(gap / 2));
        return s + " ".repeat(gap);
    };
    const border = (l: string, m: string, r: string): string =>
        l + widths.map((w) => "─".repeat(w + 2)).join(m) + r;
    const rowLine = (cells: string[]): string =>
        "│" + cells.map((c, i) => ` ${pad(c, widths[i], align[i])} `).join("│") + "│";

    console.log("\n  Markets checked summary:\n");
    console.log("  " + border("┌", "┬", "┐"));
    console.log("  " + rowLine(header));
    console.log("  " + border("├", "┼", "┤"));
    for (const r of rows) console.log("  " + rowLine(r));
    console.log("  " + border("└", "┴", "┘"));
    console.log("");
}

function writeStepSummary(): void {
    const path = process.env.GITHUB_STEP_SUMMARY;
    if (!path) return;

    const lines = [
        "## Markets: API vs Chain",
        "",
        "| Dataset | API | On-chain | Status |",
        "| --- | ---: | ---: | :---: |",
    ];
    for (const row of summary) {
        lines.push(`| ${summaryCells(row).join(" | ")} |`);
    }
    lines.push("");

    appendFileSync(path, lines.join("\n") + "\n");
}

describe("Market lookup by controller", function () {
    it("updates the controller when replacing a mint market by data", function () {
        const instance = new Llamalend();
        const first = getMintMarketByData.call(instance, "custom", LLAMMAS.sfrxeth);
        const next = getMintMarketByData.call(instance, "custom", LLAMMAS.wsteth);
        assert.strictEqual(getMintMarket.call(instance, next.controller), next);
        assert.throws(() => getMintMarket.call(instance, first.controller), /No market/);
    });

    it("rejects unknown controllers without caching them", function () {
        const instance = new Llamalend();
        assert.throws(() => getMintMarket.call(instance, ethers.ZeroAddress), /controller .* found/);
        assert.throws(() => getLendMarket.call(instance, ethers.ZeroAddress), /controller .* not found/);
        assert.throws(() => getMintMarket.call(instance, "constructor"), /No market/);
        assert.throws(() => getLendMarket.call(instance, "__proto__"), /not found/);
        assert.isEmpty(instance.mintMarkets);
        assert.isEmpty(instance.lendMarkets);
    });
});

describe("Markets: API vs Blockchain", function () {
    this.timeout(600000);

    after(function () {
        printConsoleSummary();
        writeStepSummary();
    });

    function checkLendMarkets(network: string, url: string, version: "v1" | "v2") {
        const label = `${network} lend ${version}`;
        const blacklist = network === "mainnet" && version === "v2" ? MAINNET_V2_API_BLACKLIST : undefined;
        describe(`${network} lend markets (${version})`, function () {
            const row = trackDataset(label);
            let apiInstance: Llamalend;
            let apiSnapshots: Map<string, LendMarketSnapshot>;
            let chainSnapshots: Map<string, LendMarketSnapshot>;
            let apiNames: Map<string, string>;
            let chainNames: Map<string, string>;
            let apiIds: Map<string, string>;
            let chainIds: Map<string, string>;

            before(async function () {
                apiInstance = await createInstance(url);
                await apiInstance.fetchLendMarkets({ useApi: true, version });
                apiSnapshots = collectLendSnapshots(apiInstance);
                row.api = apiSnapshots.size;
                apiNames = collectLendNames(apiInstance);
                apiIds = collectLendIds(apiInstance);

                const chainInstance = await createInstance(url);
                await chainInstance.fetchLendMarkets({ useApi: false, version });
                chainSnapshots = collectLendSnapshots(chainInstance);
                chainNames = collectLendNames(chainInstance);
                chainIds = collectLendIds(chainInstance);

                row.chain = chainSnapshots.size;
                if (!blacklist) warnAboutChainOnlyMarkets(apiSnapshots, chainSnapshots, label);
            });

            it("updates the controller when replacing a lend market by data", function () {
                const instance = new Llamalend();
                const markets = version === "v2" ? apiInstance.constants.ONE_WAY_MARKETS_V2 : apiInstance.constants.ONE_WAY_MARKETS;
                const [id] = Object.keys(markets);
                const data = markets[id];
                const first = getLendMarketByData.call(instance, id, data);
                const next = getLendMarketByData.call(instance, id, {
                    ...data, addresses: { ...data.addresses, controller: "0x0000000000000000000000000000000000000001" },
                });
                assert.strictEqual(getLendMarket.call(instance, next.addresses.controller), next);
                assert.throws(() => getLendMarket.call(instance, first.addresses.controller), /not found/);
            });

            if (version === "v2") {
                it("every v2 market has valid addresses and coin data", function () {
                    for (const [vault, market] of chainSnapshots) {
                        assert.equal(market.version, "v2");
                        assert.equal(market.addresses.vault, vault);

                        (["amm", "controller", "borrowed_token", "collateral_token", "monetary_policy", "vault"] as const)
                            .forEach((key) => {
                                assert.notEqual(
                                    market.addresses[key],
                                    toLower(ethers.ZeroAddress),
                                    `v2 market ${vault}: ${key} should not be the zero address`
                                );
                            });

                        assert.isNotEmpty(market.borrowed_token.symbol, `v2 market ${vault}: borrowed token symbol is empty`);
                        assert.isAbove(market.borrowed_token.decimals, 0, `v2 market ${vault}: borrowed token decimals invalid`);
                        assert.isNotEmpty(market.collateral_token.symbol, `v2 market ${vault}: collateral token symbol is empty`);
                        assert.isAbove(market.collateral_token.decimals, 0, `v2 market ${vault}: collateral token decimals invalid`);
                    }
                });
            }

            if (blacklist) {
                it("only omits known factory slots from the API", function () {
                    const missing = new Map([...chainIds].filter(([vault]) => !apiIds.has(vault)));
                    const totalMissing = missing.size;
                    for (const [index, vault] of blacklist) {
                        assert.equal(chainIds.get(vault), `${LEND_MARKET_ID_PREFIX.v2}-${index}`, `Invalid blacklist entry: ${vault}`);
                        missing.delete(vault);
                    }
                    row.knownMissing = totalMissing - missing.size;
                    assert.isEmpty([...missing], `Unexpected markets missing from API: ${JSON.stringify([...missing])}`);
                });
            }

            it("matches markets fetched via API against markets fetched from the blockchain", function () {
                const comparedCount = assertMatchingMarketSets(apiSnapshots, chainSnapshots, label);
                this.test!.title += ` (${comparedCount} markets compared)`;
            });

            it("has a non-empty name for every market from both sources", function () {
                for (const [vault, name] of apiNames) assert.isNotEmpty(name, `API name missing for vault ${vault}`);
                for (const [vault, name] of chainNames) assert.isNotEmpty(name, `on-chain name missing for vault ${vault}`);
            });

            it("assigns the same id to the same market regardless of fetch source", function () {
                assertSameIdForSameMarket(apiIds, chainIds, label);
            });
        });
    }

    checkLendMarkets("mainnet", ETH_RPC_URL, "v1");
    checkLendMarkets("mainnet", ETH_RPC_URL, "v2");

    describe("Mainnet mint markets (crvUSD)", function () {
        const row = trackDataset("mainnet mint markets");
        let apiSnapshots: Map<string, MintMarketSnapshot>;
        let chainSnapshots: Map<string, MintMarketSnapshot>;
        let apiIds: Map<string, string>;
        let chainIds: Map<string, string>;

        before(async function () {
            const apiInstance = await createInstance(ETH_RPC_URL);
            await apiInstance.fetchMintMarkets({ useApi: true });
            apiSnapshots = collectMintSnapshots(apiInstance);
            row.api = apiSnapshots.size;
            apiIds = collectMintIds(apiInstance);

            const chainInstance = await createInstance(ETH_RPC_URL);
            await chainInstance.fetchMintMarkets({ useApi: false });
            chainSnapshots = collectMintSnapshots(chainInstance);
            chainIds = collectMintIds(chainInstance);

            row.chain = chainSnapshots.size;
            warnAboutChainOnlyMarkets(apiSnapshots, chainSnapshots, "mainnet mint markets");
        });

        it("matches markets fetched via API against markets fetched from the blockchain", function () {
            const comparedCount = assertMatchingMarketSets(apiSnapshots, chainSnapshots, "mainnet mint markets");
            this.test!.title += ` (${comparedCount} markets compared)`;
        });

        it("assigns the same id to the same market regardless of fetch source", function () {
            assertSameIdForSameMarket(apiIds, chainIds, "mainnet mint markets");
        });
    });

    checkLendMarkets("optimism", OP_RPC_URL, "v1");
    checkLendMarkets("optimism", OP_RPC_URL, "v2");
});

describe("Built package entry", function () {
    it("loads lib/index.js in a plain Node ESM process", function () {
        // Run without tsx on purpose: tsx resolves directory imports, plain Node does not.
        const out = execFileSync(process.execPath, [
            "--input-type=module",
            "-e",
            "const m = await import('./lib/index.js'); console.log(typeof m.createLlamalend);",
        ], { cwd: path.resolve(__dirname, ".."), encoding: "utf-8" }).trim();

        assert.equal(out, "function");
    });
});
