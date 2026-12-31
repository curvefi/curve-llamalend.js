import type { Llamalend } from "../llamalend.js";
import type { ILlamma } from "../interfaces.js";

import ERC20ABI from "../constants/abis/ERC20.json" with { type: "json" };
import llammaABI from "../constants/abis/crvUSD/llamma.json" with { type: "json" };
import controllerABI from "../constants/abis/crvUSD/controller.json" with { type: "json" };
import controllerDeleverageABI from "../constants/abis/crvUSD/controller_deleverage.json" with { type: "json" };
import controllerV2ABI from "../constants/abis/crvUSD/controller_v2.json" with { type: "json" };
import LeverageZapCrvUSDABI from "../constants/abis/crvUSD/LeverageZap.json" with { type: "json" };
import DeleverageZapABI from "../constants/abis/crvUSD/DeleverageZap.json" with { type: "json" };
import HealthCalculatorZapABI from "../constants/abis/crvUSD/HealthCalculatorZap.json" with { type: "json" };
import LeverageZapABI from "../constants/abis/LeverageZap.json" with { type: "json" };
import { resolveMonetaryPolicyAbi } from "./monetaryPolicyAbi.js";

export const NATIVE_ETH_PLACEHOLDER = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

export const resolveMintControllerAbi = ({ version, is_deleverage_supported }: Pick<ILlamma, "version" | "is_deleverage_supported">): any => {
    if (version === "v2") return controllerV2ABI;
    return is_deleverage_supported ? controllerDeleverageABI : controllerABI;
};

export const setupMintMarketContracts = (llamalend: Llamalend, llammaData: ILlamma): void => {
    llamalend.setContract(llammaData.amm_address, llammaABI);
    llamalend.setContract(llammaData.controller_address, resolveMintControllerAbi(llammaData));
    llamalend.setContract(llammaData.monetary_policy_address, resolveMonetaryPolicyAbi(llammaData.monetary_policy_address));

    if (llammaData.collateral_address === NATIVE_ETH_PLACEHOLDER) {
        llamalend.setContract(llamalend.constants.WETH, ERC20ABI);
    } else {
        llamalend.setContract(llammaData.collateral_address, ERC20ABI);
    }

    llamalend.setContract(llammaData.leverage_zap, llammaData.is_deleverage_supported ? LeverageZapABI : LeverageZapCrvUSDABI);
    llamalend.setContract(llammaData.deleverage_zap, DeleverageZapABI);
    llamalend.setContract(llammaData.health_calculator_zap, HealthCalculatorZapABI);

    llamalend.constants.DECIMALS[llammaData.collateral_address] = llammaData.collateral_decimals;
};
