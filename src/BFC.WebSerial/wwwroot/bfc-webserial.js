// Each open handle owns the browser stream locks and buffers at most one read chunk.

export function isSupported() {
    return typeof navigator !== "undefined" && navigator.serial != null;
}

export async function requestPort(filtersJson) {
    const filters = filtersJson ? JSON.parse(filtersJson) : [];
    try {
        return { port: await navigator.serial.requestPort({ filters }) };
    } catch (error) {
        if (error.name === "NotFoundError") return null;
        throw error;
    }
}

export function getPorts() {
    return navigator.serial.getPorts();
}

export function getPortCount(ports) {
    return ports.length;
}

export function getPortAt(ports, index) {
    // Each .NET wrapper owns a separate JSObject, even for the same browser port.
    return { port: ports[index] };
}

export function getVendorId({ port }) {
    return port.getInfo().usbVendorId ?? -1;
}

export function getProductId({ port }) {
    return port.getInfo().usbProductId ?? -1;
}

export function isSamePort(a, b) {
    return a.port === b.port;
}

export function forget({ port }) {
    return port.forget();
}

export async function open({ port }, baudRate, dataBits, stopBits, parity, flowControl, bufferSize) {
    await port.open({ baudRate, dataBits, stopBits, parity, flowControl, bufferSize });
    let reader;
    try {
        reader = port.readable.getReader();
        const writer = port.writable.getWriter();
        const handle = {
            port,
            reader,
            writer,
            chunk: null,
            offset: 0,
            pending: null,
            error: null,
            done: false,
            closing: false,
            lastWrite: null
        };
        startRead(handle);
        return handle;
    } catch (error) {
        reader?.releaseLock();
        try { await port.close(); } catch { }
        throw error;
    }
}

async function pull(handle) {
    try {
        // Recoverable receive errors cause the browser to expose a replacement stream.
        handle.reader ??= handle.port.readable?.getReader();
        if (!handle.reader) {
            handle.done = true;
            return;
        }

        while (!handle.closing && !handle.done && !handle.chunk) {
            const { value, done } = await handle.reader.read();
            if (handle.closing) return;
            handle.done = done;
            if (value?.length) handle.chunk = value;
        }
    } catch (error) {
        if (handle.closing) return;
        handle.error = error;
        handle.reader?.releaseLock();
        handle.reader = null;
    }
}

function startRead(handle) {
    handle.pending ??= pull(handle).finally(() => { handle.pending = null; });
    return handle.pending;
}

// Waiting leaves bytes and errors in the handle so an abandoned wait cannot consume them.
export async function waitForData(handle) {
    while (!handle.chunk && !handle.error && !handle.done && !handle.closing) {
        await startRead(handle);
    }
}

export function take(handle, view) {
    if (handle.closing) return 0;
    if (handle.error) {
        const error = handle.error;
        handle.error = null;
        startRead(handle);
        throw error;
    }
    if (!handle.chunk) {
        if (handle.done) return 0;
        startRead(handle);
        return -1;
    }

    const count = Math.min(view.length, handle.chunk.length - handle.offset);
    view.set(handle.chunk.subarray(handle.offset, handle.offset + count));
    handle.offset += count;
    if (handle.offset === handle.chunk.length) {
        handle.chunk = null;
        handle.offset = 0;
        if (!handle.done) startRead(handle);
    }
    return count;
}

export function write(handle, view) {
    // A memory view only lives for this interop call. The writer owns its own copy.
    handle.lastWrite = handle.writer.write(view.slice());
}

export function getLastWrite(handle) {
    return handle.lastWrite;
}

export async function setSignals({ port }, dataTerminalReady, requestToSend, breakSignal) {
    if (dataTerminalReady < 0 && requestToSend < 0 && breakSignal < 0) return;

    const signals = {};
    if (dataTerminalReady >= 0) signals.dataTerminalReady = dataTerminalReady === 1;
    if (requestToSend >= 0) signals.requestToSend = requestToSend === 1;
    if (breakSignal >= 0) signals.break = breakSignal === 1;
    await port.setSignals(signals);
}

export async function getSignals({ port }) {
    const signals = await port.getSignals();
    return (signals.dataCarrierDetect ? 1 : 0)
        | (signals.clearToSend ? 2 : 0)
        | (signals.ringIndicator ? 4 : 0)
        | (signals.dataSetReady ? 8 : 0);
}

export async function close(handle) {
    if (!handle.closing) {
        handle.closing = true;
        handle.chunk = null;
        const { reader, writer } = handle;
        if (reader) {
            try { await reader.cancel(); } catch { }
            reader.releaseLock();
        }
        try { await writer.close(); } catch { }
        writer.releaseLock();
    }
    const { port } = handle;
    try {
        await port.close();
    } catch (error) {
        if (error.name !== "InvalidStateError" || port.readable || port.writable) throw error;
    }
}
