import type { Llamalend } from "../../llamalend.js";
import type { ILlamma } from "../../interfaces.js";
import { _getCrvUsdMarketsData } from "../../external-api.js";
import ERC20ABI from '../../constants/abis/ERC20.json' with {type: 'json'};
import llammaABI from "../../constants/abis/crvUSD/llamma.json" with {type: 'json'};
import {LLAMMAS} from "../../constants/llammas.js";
import {handleMultiCallResponse} from "../../utils.js";
import {resolveMintControllerAbi, setupMintMarketContracts, NATIVE_ETH_PLACEHOLDER} from "../setupContracts.js";

export const MINT_MARKET_V2_ID_SUFFIX = "-v2";

const BUILT_IN_CONTROLLERS: ReadonlySet<string> = new Set(Object.values(LLAMMAS).map((l) => l.controller_address));

const V1_CONTROLLERS: ReadonlySet<string> = new Set([
    ...BUILT_IN_CONTROLLERS,
    "0x652aea6b22310c89dcc506710cad24d2dba56b11",
    "0xf8c786b1064889ffd3c8a08b48d5e0c159f4cbe3",
    "0x8aca5a776a878ea1f8967e70a23b8563008f58ef",
]);

interface IFetchedMintMarket {
    index: number,
    amm: string,
    controller: string,
    monetary_policy: string,
    collateral: string,
    collateral_symbol: string,
    collateral_decimals: number,
    A: number,
}

const isRegistered = (llamalend: Llamalend, controller: string): boolean =>
    [llamalend.constants.LLAMMAS, llamalend.constants.LLAMMAS_V2]
        .some((markets) => Object.values(markets).some((l) => l.controller_address === controller));

const selectNewMarkets = <T extends { controller: string }>(llamalend: Llamalend, markets: T[], version: ILlamma["version"]): T[] =>
    markets.filter(({ controller }) =>
        V1_CONTROLLERS.has(controller) === (version === "v1") && !isRegistered(llamalend, controller));

const generateMarketId = (markets: Record<string, ILlamma>, symbol: string, version: ILlamma["version"]): string => {
    const suffix = version === "v2" ? MINT_MARKET_V2_ID_SUFFIX : "";
    let id = symbol + suffix;
    for (let i = 2; id in markets; i++) id = symbol + i + suffix;

    return id;
};

const registerMarkets = (llamalend: Llamalend, markets: IFetchedMintMarket[], version: ILlamma["version"]): void => {
    const isV1 = version === "v1";
    const registry = isV1 ? llamalend.constants.LLAMMAS : llamalend.constants.LLAMMAS_V2;

    for (const market of markets) {
        if (isRegistered(llamalend, market.controller)) continue;

        const isNativeEth = isV1 && market.collateral === llamalend.constants.WETH;

        const llammaData: ILlamma = {
            version,
            amm_address: market.amm,
            controller_address: market.controller,
            monetary_policy_address: market.monetary_policy,
            collateral_address: isNativeEth ? NATIVE_ETH_PLACEHOLDER : market.collateral,
            leverage_zap: isV1 ? llamalend.constants.ALIASES.leverage_zap_deprecated : llamalend.constants.ZERO_ADDRESS,
            deleverage_zap: llamalend.constants.ZERO_ADDRESS,
            collateral_symbol: isNativeEth ? "ETH" : market.collateral_symbol,
            collateral_decimals: market.collateral_decimals,
            min_bands: 4,
            max_bands: 50,
            default_bands: 10,
            A: market.A,
            is_deleverage_supported: isV1,
            index: market.index,
        };
        setupMintMarketContracts(llamalend, llammaData);

        const id = generateMarketId(registry, isNativeEth ? "eth" : market.collateral_symbol, version);
        registry[id] = llammaData;
        llamalend.constants.MINT_MARKET_IDS[market.controller] = id;
    }
};

export const fetchMintMarketsByAPI = async (llamalend: Llamalend, version: ILlamma["version"] = "v1"): Promise<void> => {
    if (llamalend.chainId !== 1) return;

    const markets = (await _getCrvUsdMarketsData())
        .filter((market) => !BUILT_IN_CONTROLLERS.has(market.address.toLowerCase()))
        .reverse()
        .map((market, i) => ({
            index: BUILT_IN_CONTROLLERS.size + i,
            amm: market.llamma.toLowerCase(),
            controller: market.address.toLowerCase(),
            monetary_policy: market.monetary_policy_address.toLowerCase(),
            collateral: market.collateral_token.address.toLowerCase(),
            collateral_symbol: market.collateral_token.symbol.toLowerCase(),
            collateral_decimals: market.collateral_token.decimals,
            A: market.amm_a,
        }));

    registerMarkets(llamalend, selectNewMarkets(llamalend, markets, version), version);
};

export const fetchMintMarketsByBlockchain = async (llamalend: Llamalend, version: ILlamma["version"] = "v1"): Promise<void> => {
    if (llamalend.chainId !== 1) return;

    const factoryContract = llamalend.contracts[llamalend.constants.FACTORY].contract;
    const factoryMulticallContract = llamalend.contracts[llamalend.constants.FACTORY].multicallContract;

    const N1 = BUILT_IN_CONTROLLERS.size;
    const N2 = await factoryContract.n_collaterals(llamalend.constantOptions);

    const coreCallsMap = ['collaterals', 'amms', 'controllers'];
    let calls = [];
    for (let i = N1; i < N2; i++) {
        calls.push(
            factoryMulticallContract.collaterals(i),
            factoryMulticallContract.amms(i),
            factoryMulticallContract.controllers(i)
        );
    }

    const coreAddresses = (await llamalend.multicallProvider.all(calls) as string[]).map((c) => c.toLowerCase());
    const { collaterals, amms, controllers } = handleMultiCallResponse(coreCallsMap, coreAddresses) as {
        collaterals: string[]; amms: string[]; controllers: string[];
    };

    const markets = selectNewMarkets(llamalend, controllers.map((controller, i) => ({
        index: N1 + i,
        amm: amms[i],
        controller,
        collateral: collaterals[i],
    })), version);
    if (markets.length === 0) return;

    const controllerABI = resolveMintControllerAbi({ version, is_deleverage_supported: version === "v1" });
    const detailsCallsMap = ['symbols', 'decimals', 'amm_a', 'monetary_policies'];
    calls = [];
    for (const { amm, controller, collateral } of markets) {
        llamalend.setContract(collateral, ERC20ABI);
        llamalend.setContract(amm, llammaABI);
        llamalend.setContract(controller, controllerABI);

        calls.push(
            llamalend.contracts[collateral].multicallContract.symbol(),
            llamalend.contracts[collateral].multicallContract.decimals(),
            llamalend.contracts[amm].multicallContract.A(),
            llamalend.contracts[controller].multicallContract.monetary_policy()
        );
    }

    const { symbols, decimals, amm_a, monetary_policies } = handleMultiCallResponse(detailsCallsMap, await llamalend.multicallProvider.all(calls)) as {
        symbols: string[]; decimals: bigint[]; amm_a: bigint[]; monetary_policies: string[];
    };

    registerMarkets(llamalend, markets.map((market, i) => ({
        ...market,
        monetary_policy: monetary_policies[i].toLowerCase(),
        collateral_symbol: symbols[i].toLowerCase(),
        collateral_decimals: Number(decimals[i]),
        A: Number(amm_a[i]),
    })), version);
};
