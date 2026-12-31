import type { Call } from "@curvefi/ethcall";
import { StatsBaseModule } from "../common/statsBase.js";

export class StatsV2Module extends StatsBaseModule {
    protected _adminFeeCalls(): Call[] {
        return [];
    }

    protected _adminFeesXYCalls(): Call[] {
        return [];
    }
}
