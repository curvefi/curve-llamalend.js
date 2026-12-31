import { MintMarketTemplate } from "./MintMarketTemplate.js";
import type { ILlamma } from "../interfaces.js";
import type { Llamalend } from "../llamalend.js";
import { setupMintMarketContracts } from "./setupContracts.js";

const createMintMarket = (id: string, llammaData: ILlamma, llamalend: Llamalend): MintMarketTemplate<'v1'> | MintMarketTemplate<'v2'> => {
    return llammaData.version === 'v2'
        ? new MintMarketTemplate<'v2'>(id, llammaData, llamalend)
        : new MintMarketTemplate<'v1'>(id, llammaData, llamalend);
}

export const getMintMarket = function (this: Llamalend, idOrController: string): MintMarketTemplate<'v1'> | MintMarketTemplate<'v2'> {
    const mintMarketId = this.constants.MINT_MARKET_IDS[idOrController.toLowerCase()] ?? idOrController;
    if (typeof mintMarketId !== "string" || mintMarketId in Object.prototype) throw new Error(`No market with id or controller ${idOrController} found`);
    if (!(mintMarketId in this.mintMarkets)) {
        const llammaData = this.constants.LLAMMAS[mintMarketId] || this.constants.LLAMMAS_V2[mintMarketId];
        if (!llammaData) throw new Error(`No market with id or controller ${idOrController} found`);
        this.mintMarkets[mintMarketId] = createMintMarket(mintMarketId, llammaData, this)
    }
    return this.mintMarkets[mintMarketId]
}

export const getMintMarketByData = function (this: Llamalend, id: string, llammaData: ILlamma): MintMarketTemplate<'v1'> | MintMarketTemplate<'v2'> {
    setupMintMarketContracts(this, llammaData);
    const ids = this.constants.MINT_MARKET_IDS;
    const previous = this.mintMarkets[id]?.controller.toLowerCase();
    this.mintMarkets[id] = createMintMarket(id, llammaData, this);

    if (previous && ids[previous] === id) delete ids[previous];
    ids[llammaData.controller_address.toLowerCase()] = id;
    return this.mintMarkets[id];
}
