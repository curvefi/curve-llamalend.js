import type { Call } from "@curvefi/ethcall";
import { StatsBaseModule } from "../common/statsBase.js";

export class StatsV1Module extends StatsBaseModule {
    protected _adminFeeCalls(): Call[] {
        return [this.llamalend.contracts[this.market.address].multicallContract.admin_fee()];
    }

    protected _adminFeesXYCalls(): Call[] {
        const ammContract = this.llamalend.contracts[this.market.address].multicallContract;

        return [ammContract.admin_fees_x(), ammContract.admin_fees_y()];
    }
}
