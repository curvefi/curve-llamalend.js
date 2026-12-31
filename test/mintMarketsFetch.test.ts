import { assert } from "chai";
import { ethers } from "ethers";
import FactoryABI from "../src/constants/abis/crvUSD/Factory.json" with { type: "json" };
import { ALIASES_ETHEREUM } from "../src/constants/aliases.js";
import { LLAMMAS } from "../src/constants/llammas.js";
import { _getCrvUsdMarketsData } from "../src/external-api.js";
import { Llamalend } from "../src/llamalend.js";
import { getMintMarket } from "../src/mintMarkets/index.js";
import { totalSupply } from "../src/utils.js";

type FactoryMarket = { version: "v1" | "v2", symbol: string, decimals: number, controller: string, amm: string, collateral: string, policy: string };
type Call = { contract: { address: string }, name: string, params: unknown[] };

const WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
const address = (seed: string): string => ethers.dataSlice(ethers.id(seed), 12);
const market = (version: "v1" | "v2", symbol: string, controller?: string, collateral?: string): FactoryMarket => ({
    version, symbol,
    decimals: symbol.endsWith("BTC") ? 8 : 18,
    controller: controller ?? address(`controller ${version} ${symbol}`),
    amm: address(`amm ${version} ${symbol} ${controller}`),
    collateral: collateral ?? address(`collateral ${symbol}`),
    policy: address("policy"),
});

const BUILT_IN = Object.values(LLAMMAS).map((l) => ({
    ...market("v1", l.collateral_symbol, l.controller_address, l.collateral_address), amm: l.amm_address, policy: l.monetary_policy_address,
}));
const TODAY = [
    ...BUILT_IN,
    market("v1", "weETH", "0x652aea6b22310c89dcc506710cad24d2dba56b11"),
    market("v1", "cbBTC", "0xf8c786b1064889ffd3c8a08b48d5e0c159f4cbe3"),
    market("v1", "LBTC", "0x8aca5a776a878ea1f8967e70a23b8563008f58ef"),
];
const V1_TODAY = [...Object.keys(LLAMMAS), "weeth", "cbbtc", "lbtc"];
const WITH_V2 = [...TODAY, market("v2", "wstETH"), market("v2", "WETH", undefined, WETH), market("v2", "WBTC"), market("v2", "wstETH", address("one more"))];
const V2_LATER = ["wsteth-v2", "weth-v2", "wbtc-v2", "wsteth2-v2"];

function setup(factory: FactoryMarket[]) {
    const llamalend = new Llamalend();
    const { constants } = llamalend;
    constants.LLAMMAS = { ...LLAMMAS };
    constants.MINT_MARKET_IDS = Object.fromEntries(Object.entries(LLAMMAS).map(([id, l]) => [l.controller_address, id]));
    constants.ZERO_ADDRESS = ethers.ZeroAddress;
    constants.ALIASES = ALIASES_ETHEREUM;
    constants.COINS = { crvusd: llamalend.crvUsdAddress };

    const read = ({ contract, name, params }: Call): unknown => {
        const target = contract.address.toLowerCase();
        if (target === constants.FACTORY) return factory[Number(params[0])][({ collaterals: "collateral", amms: "amm", controllers: "controller" } as const)[name]!];
        const found = factory.find((m) => [m.controller, m.amm, m.collateral].includes(target));
        switch (name) {
            case "monetary_policy": return found!.policy;
            case "symbol": return found!.symbol;
            case "decimals": return BigInt(found!.decimals);
            case "A": return BigInt(100);
            case "minted": return BigInt(3) * BigInt(10) ** BigInt(18);
            case "redeemed": return BigInt(10) ** BigInt(18);
            case "debt": return BigInt(0);
            default: throw Error(`Unexpected call ${name}`);
        }
    };
    const respond = async (requests: Call[]) => requests.map(read);
    llamalend.multicallProvider = { all: respond } as unknown as Llamalend["multicallProvider"];

    llamalend.setContract(constants.FACTORY, FactoryABI);
    const { multicallContract } = llamalend.contracts[constants.FACTORY];
    llamalend.contracts[constants.FACTORY] = { contract: { n_collaterals: async () => BigInt(factory.length) }, multicallContract } as any;

    globalThis.fetch = async () => new Response(JSON.stringify({ data: factory.map((m) => ({
        address: ethers.getAddress(m.controller), llamma: ethers.getAddress(m.amm), amm_a: 100, monetary_policy_address: ethers.getAddress(m.policy),
        collateral_token: { address: ethers.getAddress(m.collateral), symbol: m.symbol, decimals: m.decimals },
    })).reverse() }));
    (_getCrvUsdMarketsData as unknown as { clear: () => void }).clear();

    return llamalend;
}

describe("Loading mint markets by version", function () {
    const originalFetch = globalThis.fetch;
    after(function () {
        globalThis.fetch = originalFetch;
        (_getCrvUsdMarketsData as unknown as { clear: () => void }).clear();
    });

    for (const useApi of [true, false]) {
        describe(useApi ? "from the API" : "from the blockchain", function () {
            it("loads v1 markets by default", async function () {
                const llamalend = setup(WITH_V2);
                await llamalend.fetchMintMarkets({ useApi });
                assert.deepEqual(llamalend.getMintMarketList(), V1_TODAY);
            });

            it("has an empty list of v2 markets until they are deployed", async function () {
                const llamalend = setup(TODAY);
                assert.deepEqual(llamalend.getMintMarketList({ version: "v2" }), []);

                await llamalend.fetchMintMarkets({ useApi, version: "v2" });
                assert.deepEqual(llamalend.getMintMarketList({ version: "v2" }), []);
                assert.deepEqual(llamalend.getMintMarketList({ version: "v1" }), Object.keys(LLAMMAS));

                await llamalend.fetchMintMarkets({ useApi, version: "v1" });
                assert.deepEqual(llamalend.getMintMarketList({ version: "v2" }), []);
                assert.deepEqual(llamalend.getMintMarketList({ version: "v1" }), V1_TODAY);
                assert.deepEqual(llamalend.getMintMarketList(), V1_TODAY);
            });

            const orders: Record<string, (load: (version: "v1" | "v2") => Promise<void>) => Promise<unknown>> = {
                "v1, then v2": async (load) => { await load("v1"); await load("v2"); },
                "v2, then v1": async (load) => { await load("v2"); await load("v1"); },
                "both at once": (load) => Promise.all([load("v1"), load("v2")]),
                "each one twice at once": (load) => Promise.all([load("v1"), load("v2"), load("v1"), load("v2")]),
                "each one again": async (load) => { for (const v of ["v1", "v2", "v1", "v2"] as const) await load(v); },
            };
            for (const [name, run] of Object.entries(orders)) {
                it(`gives the same markets for ${name}`, async function () {
                    const llamalend = setup(WITH_V2);
                    await run((version) => llamalend.fetchMintMarkets({ useApi, version }));

                    assert.deepEqual(llamalend.getMintMarketList({ version: "v1" }), V1_TODAY);
                    assert.deepEqual(llamalend.getMintMarketList({ version: "v2" }), V2_LATER);
                    assert.deepEqual(llamalend.getMintMarketList(), [...V1_TODAY, ...V2_LATER]);

                    WITH_V2.forEach(({ version, controller, decimals }, index) => {
                        const loaded = getMintMarket.call(llamalend, ethers.getAddress(controller));
                        assert.strictEqual(getMintMarket.call(llamalend, loaded.id), loaded);
                        assert.strictEqual(loaded.version, version, loaded.id);
                        assert.strictEqual(loaded.controller, controller, loaded.id);
                        if (index >= BUILT_IN.length) {
                            assert.strictEqual(loaded.index, index, loaded.id);
                            assert.strictEqual(loaded.collateralDecimals, decimals, loaded.id);
                        }
                    });
                    assert.strictEqual(getMintMarket.call(llamalend, "weth-v2").collateral, WETH);
                });
            }

            it("counts the loaded markets of both versions in the total supply", async function () {
                const llamalend = setup(WITH_V2);
                await llamalend.fetchMintMarkets({ useApi, version: "v1" });
                assert.strictEqual((await totalSupply.call(llamalend)).minted, String(2 * V1_TODAY.length));
                await llamalend.fetchMintMarkets({ useApi, version: "v2" });
                assert.strictEqual((await totalSupply.call(llamalend)).minted, String(2 * WITH_V2.length));
            });
        });
    }
});
