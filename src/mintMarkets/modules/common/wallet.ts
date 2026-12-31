import type { Llamalend } from "../../../llamalend.js";
import type { MintMarketTemplate } from "../../MintMarketTemplate.js";
import {
    getBalances,
} from "../../../utils.js";

export class WalletModule {
    protected market: MintMarketTemplate;
    protected llamalend: Llamalend;

    constructor(market: MintMarketTemplate) {
        this.market = market;
        this.llamalend = market.getLlamalend();
    }

    public async balances(address = ""): Promise<{ collateral: string, stablecoin: string }> {
        const [collateral, stablecoin] = await getBalances.call(this.llamalend, [this.market.collateral, this.llamalend.crvUsdAddress], address);
        return { stablecoin, collateral }
    }
}
