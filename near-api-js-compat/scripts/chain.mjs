// Minimal JSON-RPC helpers, independent of the library under test.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Pass several URLs to move on to the next provider when one is rate limiting.
export async function rpc(urls, method, params) {
    for (let attempt = 0; ; attempt++) {
        const url = [urls].flat()[attempt % [urls].flat().length];
        let failure;
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ jsonrpc: '2.0', id: 'dontcare', method, params }),
                signal: AbortSignal.timeout(20000)
            });
            const body = await response.json();
            const limited = response.status === 429 || body.error?.code === -429;
            if (!limited && response.status < 500) {
                if (body.error) throw Object.assign(new Error(JSON.stringify(body.error).slice(0, 1000)), { rpcError: true });
                return body.result;
            }
            failure = new Error(`${response.status} ${JSON.stringify(body).slice(0, 200)}`);
        } catch (e) {
            if (e.rpcError) throw e;
            failure = e;
        }
        if (attempt === 7) throw failure;
        await sleep(250 * 2 ** Math.min(attempt, 4) * (0.75 + Math.random() / 2));
    }
}

export class ContractError extends Error {}

export async function view(url, contract, method, args = {}) {
    const query = {
        request_type: 'call_function', finality: 'optimistic', account_id: contract, method_name: method,
        args_base64: Buffer.from(JSON.stringify(args)).toString('base64')
    };
    let result;
    try {
        result = await rpc(url, 'query', query);
    } catch (e) {
        if (/CONTRACT_EXECUTION_ERROR|GuestPanic/.test(e.message)) throw new ContractError(e.message);
        throw e;
    }
    if (result.error) throw new ContractError(result.error);
    return result.result.length ? JSON.parse(Buffer.from(result.result).toString('utf8')) : null;
}

export const viewPage = async (url, contract, path) => {
    const request = { accountId: null, path, params: {}, query: {}, preloads: {} };
    const { contentType, body } = await view(url, contract, 'web4_get', { request });
    return { contentType, body: Buffer.from(body, 'base64') };
};

export async function pool(items, size, task) {
    const queue = [...items.entries()];
    const results = [];
    await Promise.all(Array.from({ length: size }, async () => {
        for (let next; (next = queue.shift());) results[next[0]] = await task(next[1]);
    }));
    return results;
}
