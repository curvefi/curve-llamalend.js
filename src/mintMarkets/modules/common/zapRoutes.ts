export const ZAP_ROUTES_COUNT = 5;

export const getBestRouteIdx = (_amounts: bigint[]): number => {
    let bestIdx = 0;
    for (let i = 1; i < ZAP_ROUTES_COUNT; i++) {
        if (_amounts[i] > _amounts[bestIdx]) bestIdx = i;
    }

    return bestIdx;
}
