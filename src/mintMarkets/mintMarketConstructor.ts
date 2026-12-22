import { MintMarketTemplate } from "./MintMarketTemplate.js";
import type { ILlamma } from "../interfaces.js";
import type { Llamalend } from "../llamalend.js";
import { setupMintMarketContracts } from "./setupContracts.js";

export const getMintMarket = function (this: Llamalend, idOrController: string): MintMarketTemplate {
    const mintMarketId = this.constants.MINT_MARKET_IDS[idOrController.toLowerCase()] ?? idOrController;
    if (typeof mintMarketId !== "string" || mintMarketId in Object.prototype) throw new Error(`No market with id or controller ${idOrController} found`);
    if (!(mintMarketId in this.mintMarkets)) {
        const llammaData = this.constants.LLAMMAS[mintMarketId];
        if (!llammaData) throw new Error(`No market with id or controller ${idOrController} found`);
        this.mintMarkets[mintMarketId] = new MintMarketTemplate(mintMarketId, llammaData, this)
    }
    return this.mintMarkets[mintMarketId]
}

export const getMintMarketByData = function (this: Llamalend, id: string, llammaData: ILlamma): MintMarketTemplate {
    setupMintMarketContracts(this, llammaData);
    const ids = this.constants.MINT_MARKET_IDS;
    const previous = this.mintMarkets[id]?.controller.toLowerCase();
    this.mintMarkets[id] = new MintMarketTemplate(id, llammaData, this);

    if (previous && ids[previous] === id) delete ids[previous];
    ids[llammaData.controller_address.toLowerCase()] = id;
    return this.mintMarkets[id];
}
