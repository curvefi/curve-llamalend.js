import { assert } from "chai";
import { ethers, parseUnits } from "ethers";
import { LLAMMAS } from "../src/constants/llammas.js";
import type { ILlamma } from "../src/interfaces.js";
import { Llamalend } from "../src/llamalend.js";
import { getMintMarketByData } from "../src/mintMarkets/mintMarketConstructor.js";
import { resolveMintControllerAbi } from "../src/mintMarkets/setupContracts.js";

const SIGNER = "0x000000000000000000000000000000000000dEaD";
const ZERO = ethers.ZeroAddress;
const WAD = parseUnits("1");
const wad = (amount: number): bigint => BigInt(amount) * WAD;

const DATA: Record<"legacy" | "v1" | "v2", ILlamma> = {
    legacy: LLAMMAS.wsteth,
    v1: { ...LLAMMAS.wsteth, is_deleverage_supported: true, index: 6 },
    v2: { ...LLAMMAS.wsteth, version: "v2", leverage_zap: ZERO, deleverage_zap: ZERO, index: 9 },
};
type Kind = keyof typeof DATA;
const KINDS = Object.keys(DATA) as Kind[];

type Position = { collateral: bigint, stablecoin: bigint, debt: bigint, n1: bigint, n2: bigint };
const HEALTHY: Position = { collateral: wad(10), stablecoin: BigInt(0), debt: wad(1000), n1: BigInt(20), n2: BigInt(29) };
const SOFT_LIQUIDATION: Position = { collateral: wad(6), stablecoin: wad(400), debt: wad(1000), n1: BigInt(20), n2: BigInt(29) };
const NO_LOAN: Position = { collateral: BigInt(0), stablecoin: BigInt(0), debt: BigInt(0), n1: BigInt(0), n2: BigInt(0) };

function setup(kind: Kind, position: Position, activeBand = 23) {
    const llamalend = new Llamalend();
    llamalend.signerAddress = SIGNER;
    llamalend.constantOptions = { gasLimit: 1 };
    llamalend.updateFeeData = async () => {};
    llamalend.constants.ZERO_ADDRESS = ZERO;
    llamalend.constants.DECIMALS[llamalend.crvUsdAddress] = 18;
    const market = getMintMarketByData.call(llamalend, "test", DATA[kind]);

    const calls: { method: string, args: unknown[] }[] = [];
    const returns: Record<string, unknown> = {
        loan_exists: position.debt > BigInt(0),
        debt: position.debt,
        user_state: [position.collateral, position.stablecoin, position.debt, position.n2 - position.n1 + BigInt(1)],
        read_user_tick_numbers: [position.n1, position.n2],
        active_band_with_skip: BigInt(activeBand),
        calculate_debt_n1: BigInt(50),
        tokens_to_liquidate: position.debt - position.stablecoin,
        allowance: ethers.MaxUint256,
    };
    const stub = (abi?: ethers.InterfaceAbi) => {
        const iface = abi ? new ethers.Interface(abi) : undefined;
        const call = (method: string) => async (...params: unknown[]) => {
            const args = params.slice(0, -1);
            iface?.encodeFunctionData(method, args);
            calls.push({ method, args });
            return returns[method] ?? { hash: method };
        };
        return { contract: new Proxy({}, {
            get: (_, method: string) => Object.assign(call(method), { estimateGas: async () => BigInt(100000) }),
        }) };
    };
    llamalend.contracts = Object.assign(Object.create(llamalend.contracts), {
        [market.controller]: stub(resolveMintControllerAbi(DATA[kind])),
        [market.address]: stub(),
        [market.collateral]: stub(),
        [llamalend.crvUsdAddress]: stub(),
    });
    const sent = (method: string): unknown[] => {
        const found = calls.filter((c) => c.method === method);
        assert.lengthOf(found, 1, method);
        return found[0].args;
    };

    return { market, sent };
}

const paths = (value: object, prefix = ""): string[] => Object.entries(value).flatMap(([key, v]) =>
    typeof v === "function" ? [prefix + key] : paths(v, `${prefix}${key}.`));

describe("Mint market versions", function () {
    it("have the same namespaces and methods", function () {
        const methods = KINDS.map((kind) => {
            const { prices, amm, loan, userPosition, stats, wallet, leverage, leverageV2, leverageZapV2, deleverage } = setup(kind, HEALTHY).market;
            return paths({ prices, amm, loan, userPosition, stats, wallet, leverage, leverageV2, leverageZapV2, deleverage });
        });
        assert.isAbove(methods[0].length, 100);
        assert.deepEqual(methods[1], methods[0]);
        assert.deepEqual(methods[2], methods[0]);
    });

    it("know their version", function () {
        assert.deepEqual(KINDS.map((kind) => setup(kind, HEALTHY).market.version), ["v1", "v1", "v2"]);
    });

    it("v2 has none of the v1 leverage zaps, whatever the data says", function () {
        const market = getMintMarketByData.call(new Llamalend(), "test", { ...DATA.v2, is_deleverage_supported: true });
        assert.isFalse(market.isDeleverageSupported);
        assert.isFalse(market.leverageV2.hasLeverage());
    });

    const expected: Record<Kind, Record<string, unknown[]>> = {
        legacy: {
            create_loan: [wad(10), wad(1000), 10],
            borrow_more: [wad(1), wad(100)],
            add_collateral: [wad(1), SIGNER],
            remove_collateral: [wad(1), false],
            repay: [wad(100), SIGNER, BigInt(19), false],
            liquidate: [SIGNER, wad(396), false],
            liquidate_extended: [SIGNER, wad(198), String(WAD / BigInt(2)), false, ZERO, []],
        },
        v1: {
            create_loan: [wad(10), wad(1000), 10],
            borrow_more: [wad(1), wad(100)],
            add_collateral: [wad(1), SIGNER],
            remove_collateral: [wad(1)],
            repay: [wad(100), SIGNER, BigInt(19)],
            liquidate: [SIGNER, wad(396)],
            liquidate_extended: [SIGNER, wad(198), String(WAD / BigInt(2)), ZERO, []],
        },
        v2: {
            create_loan: [wad(10), wad(1000), 10, SIGNER, ZERO, "0x"],
            borrow_more: [wad(1), wad(100), SIGNER, ZERO, "0x"],
            add_collateral: [wad(1), SIGNER],
            remove_collateral: [wad(1), SIGNER],
            repay: [wad(100), SIGNER, BigInt(19), ZERO, "0x", false],
            liquidate: [SIGNER, wad(396), WAD, ZERO, "0x"],
            liquidate_extended: [SIGNER, wad(198), String(WAD / BigInt(2)), ZERO, "0x"],
        },
    };

    for (const kind of KINDS) {
        describe(kind, function () {
            it("creates a loan", async function () {
                const { market, sent } = setup(kind, NO_LOAN);
                await market.loan.createLoan(10, 1000, 10);
                assert.deepEqual(sent("create_loan"), expected[kind].create_loan);
            });

            it("changes a loan", async function () {
                const { market, sent } = setup(kind, HEALTHY);
                await market.loan.borrowMore(1, 100);
                await market.loan.addCollateral(1);
                await market.loan.removeCollateral(1);
                await market.loan.repay({ debt: 100 });
                for (const method of ["borrow_more", "add_collateral", "remove_collateral", "repay"]) {
                    assert.deepEqual(sent(method), expected[kind][method], method);
                }
            });

            it("self-liquidates fully", async function () {
                const { market, sent } = setup(kind, SOFT_LIQUIDATION);
                await market.loan.selfLiquidate(1);
                assert.deepEqual(sent("liquidate"), expected[kind].liquidate);
            });

            it("self-liquidates partially", async function () {
                const { market, sent } = setup(kind, SOFT_LIQUIDATION);
                const frac = await market.loan.calcPartialFrac(300);
                assert.deepEqual(frac, { frac: String(WAD / BigInt(2)), fracDecimal: "0.5", amount: "300" });
                await market.loan.partialSelfLiquidate(frac, 1);
                assert.deepEqual(sent(kind === "v2" ? "liquidate" : "liquidate_extended"), expected[kind].liquidate_extended);
            });

            it("keeps the bands of a position in soft liquidation", async function () {
                const { market } = setup(kind, SOFT_LIQUIDATION);
                assert.deepEqual(await market.loan.repayBands({ debt: 100 }), [29, 20]);
            });

            it("reports a missing loan", async function () {
                const { market } = setup(kind, NO_LOAN);
                for (const action of [
                    () => market.loan.borrowMoreMaxRecv(1),
                    () => market.loan.maxRemovable(),
                    () => market.loan.repayBands({ debt: 1 }),
                    () => market.loan.repay({ debt: 1 }),
                ]) {
                    const error = await action().then(() => undefined, (e: Error) => e);
                    assert.match(String(error), /does not exist/);
                }
            });
        });
    }

    describe("repay with shrink", function () {
        const debt = 100;

        for (const kind of ["legacy", "v1"] as const) {
            it(`is not available for ${kind}`, async function () {
                const { market } = setup(kind, SOFT_LIQUIDATION);
                const loan = market.loan as { repay: (params: object) => Promise<string>, repayBands: (params: object) => Promise<unknown> };
                assert.isFalse(await market.loan.isRepayWithShrinkAvailable());
                for (const action of [() => loan.repay({ debt, shrink: true }), () => loan.repayBands({ debt, shrink: true })]) {
                    const error = await action().then(() => undefined, (e: Error) => e);
                    assert.match(String(error), /shrink is not supported/);
                }
            });
        }

        const v2Loan = (position: Position, activeBand?: number) => {
            const { market, sent } = setup("v2", position, activeBand);
            if (market.version !== "v2") throw Error("Wrong version");
            return { loan: market.loan, sent };
        };

        it("is sent to the v2 controller", async function () {
            const { loan, sent } = v2Loan(SOFT_LIQUIDATION);
            await loan.repay({ debt, shrink: true });
            assert.deepEqual(sent("repay").slice(-1), [true]);
        });

        it("cuts off the converted bands and spends the converted stablecoin", async function () {
            const { loan, sent } = v2Loan(SOFT_LIQUIDATION);
            assert.isTrue(await loan.isRepayWithShrinkAvailable());
            assert.deepEqual(await loan.repayBands({ debt, shrink: true }), [55, 50]);
            assert.deepEqual(sent("calculate_debt_n1"), [wad(6), wad(500), 6, SIGNER]);
        });

        it("keeps the number of bands of a healthy position", async function () {
            const { loan, sent } = v2Loan(HEALTHY, 10);
            assert.isFalse(await loan.isRepayWithShrinkAvailable());
            assert.deepEqual(await loan.repayBands({ debt, shrink: true }), [59, 50]);
            assert.deepEqual(sent("calculate_debt_n1"), [wad(10), wad(900), 10, SIGNER]);
        });

        it("needs at least 4 bands left", async function () {
            assert.isTrue(await v2Loan(SOFT_LIQUIDATION, 25).loan.isRepayWithShrinkAvailable());
            assert.isFalse(await v2Loan(SOFT_LIQUIDATION, 26).loan.isRepayWithShrinkAvailable());
        });
    });
});
