import type { Call } from "@curvefi/ethcall";
import type { TAmount } from "../../../interfaces.js";
import { UserPositionModule } from "../common/userPosition.js";

export class UserPositionLegacyModule extends UserPositionModule {
    protected override _extraHealthCalls(): Call[] {
        return [];
    }

    public override async getCurrentLeverageParams(): Promise<{ stateCollateral: string, totalDepositFromUser: TAmount }> {
        throw Error("This market does not support leverage");
    }

    public override async currentPnL(): Promise<Record<string, string>> {
        throw Error("This market does not support leverage");
    }
}
