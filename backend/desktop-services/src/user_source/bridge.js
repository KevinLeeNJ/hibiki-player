(() => {
    const meta = JSON.parse(globalThis.__lxMetaJson || '{}');
    let requestHandler = null;
    const initState = { inited: false, data: null, updateAlert: null };
    globalThis.__lxInitState = initState;

    function toBytes(input, encoding) {
        if (input instanceof Uint8Array) return Array.from(input);
        if (input instanceof ArrayBuffer) return Array.from(new Uint8Array(input));
        if (Array.isArray(input)) return input.map((v) => v & 0xff);
        const enc = String(encoding || 'utf8').toLowerCase();
        return __lx_buf_from(String(input ?? ''), enc);
    }

    function fromBytes(bytes, encoding) {
        const arr = toBytes(bytes, 'raw');
        const enc = String(encoding || 'utf8').toLowerCase();
        return __lx_buf_to_string(arr, enc);
    }

    const buffer = {
        from(input, encoding) {
            return new Uint8Array(toBytes(input, encoding));
        },
        bufToString(buf, encoding) {
            return fromBytes(buf, encoding);
        },
    };

    const crypto = {
        aesEncrypt(buf, mode, key, iv) {
            const raw = __lx_aes_encrypt(
                toBytes(buf, 'utf8'),
                String(mode || 'aes-128-cbc'),
                toBytes(key, 'utf8'),
                iv == null ? [] : toBytes(iv, 'utf8'),
            );
            return new Uint8Array(raw);
        },
        rsaEncrypt(buf, key) {
            const raw = __lx_rsa_encrypt(toBytes(buf, 'utf8'), String(key || ''));
            return new Uint8Array(raw);
        },
        randomBytes(size) {
            return new Uint8Array(__lx_random_bytes(Number(size) || 0));
        },
        md5(str) {
            return __lx_md5(toBytes(str, 'utf8'));
        },
    };

    const zlib = {
        inflate(buf) {
            return Promise.resolve(new Uint8Array(__lx_zlib_inflate(toBytes(buf, 'raw'))));
        },
        deflate(buf) {
            return Promise.resolve(new Uint8Array(__lx_zlib_deflate(toBytes(buf, 'raw'))));
        },
    };

    const lx = {
        EVENT_NAMES: {
            request: 'request',
            inited: 'inited',
            updateAlert: 'updateAlert',
        },
        version: '2.0.0',
        env: 'desktop',
        currentScriptInfo: meta,
        on(eventName, handler) {
            if (eventName === 'request' && typeof handler === 'function') {
                requestHandler = handler;
            }
        },
        send(eventName, data) {
            if (eventName === 'inited') {
                initState.inited = true;
                initState.data = data ?? null;
            } else if (eventName === 'updateAlert') {
                initState.updateAlert = data ?? null;
            }
            return Promise.resolve();
        },
        request(url, options, callback) {
            let cancelled = false;
            const opts = typeof options === 'function' ? {} : (options || {});
            const cb = typeof options === 'function' ? options : callback;
            try {
                const rawJson = __lx_http_request(String(url || ''), JSON.stringify(opts));
                const parsed = JSON.parse(rawJson);
                if (!cancelled && typeof cb === 'function') {
                    if (parsed.error) {
                        cb(new Error(parsed.error), null, null);
                    } else {
                        let body = parsed.bodyText;
                        try {
                            body = JSON.parse(parsed.bodyText);
                        } catch (_e) {
                            // keep raw text
                        }
                        const resp = {
                            statusCode: parsed.statusCode,
                            headers: parsed.headers || {},
                            body,
                            raw: parsed.bodyText,
                        };
                        cb(null, resp, body);
                    }
                }
            } catch (err) {
                if (!cancelled && typeof cb === 'function') {
                    cb(err instanceof Error ? err : new Error(String(err)), null, null);
                }
            }
            return () => {
                cancelled = true;
            };
        },
        utils: { crypto, buffer, zlib },
    };

    globalThis.lx = lx;
    globalThis.__lxPending = { done: false, ok: false, value: '' };
    globalThis.__lxInvokeRequest = (source, action, infoJson) => {
        globalThis.__lxPending = { done: false, ok: false, value: '' };
        if (typeof requestHandler !== 'function') {
            globalThis.__lxPending = {
                done: true,
                ok: false,
                value: 'Script did not register lx.on("request") handler',
            };
            return;
        }
        try {
            const info = JSON.parse(infoJson);
            Promise.resolve(requestHandler({ source, action, info })).then(
                (res) => {
                    globalThis.__lxPending = {
                        done: true,
                        ok: true,
                        value: typeof res === 'string' ? res : String(res ?? ''),
                    };
                },
                (err) => {
                    globalThis.__lxPending = {
                        done: true,
                        ok: false,
                        value: err && err.message ? String(err.message) : String(err),
                    };
                },
            );
        } catch (err) {
            globalThis.__lxPending = {
                done: true,
                ok: false,
                value: err && err.message ? String(err.message) : String(err),
            };
        }
    };
})();
