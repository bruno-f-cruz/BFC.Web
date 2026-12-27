// WebUSB bindings for BFC.WebUsb. Errors are rethrown with their DOMException name in the
// message, so the .NET side can tell an access failure from a disconnection.

// Each .NET wrapper receives its own object. Lifecycle operations still coordinate through
// the browser USBDevice, which may be discovered by multiple wrappers.
const connections = new WeakMap();

function rethrow(e) {
    if (e && e.name && e.message && !e.message.startsWith(e.name)) {
        throw new Error(`${e.name}: ${e.message}`, { cause: e });
    }
    throw e;
}

export function isSupported() {
    return typeof navigator !== "undefined" && navigator.usb != null;
}

export function getPlatform() {
    if (typeof navigator === "undefined") return "";
    return navigator.userAgentData?.platform || navigator.platform || "";
}

export async function requestDevice(filtersJson) {
    const filters = filtersJson ? JSON.parse(filtersJson) : [];
    try {
        const device = await navigator.usb.requestDevice({ filters });
        return { device };
    } catch (e) {
        // The user dismissed the device chooser, or no device matched the filters.
        if (e?.name === "NotFoundError") return null;
        rethrow(e);
    }
}

export async function getDevices() {
    try {
        const devices = await navigator.usb.getDevices();
        return devices.map(device => ({ device }));
    } catch (e) {
        rethrow(e);
    }
}

export function getDeviceCount(devices) {
    return devices.length;
}

export function getDeviceAt(devices, index) {
    return devices[index];
}

export function getVendorId({ device }) {
    return device.vendorId;
}

export function getProductId({ device }) {
    return device.productId;
}

export function getSerialNumber({ device }) {
    return device.serialNumber ?? null;
}

export function getProductName({ device }) {
    return device.productName ?? null;
}

export function isOpened({ device }) {
    return device.opened;
}

export function isSameDevice(a, b) {
    return a.device === b.device;
}

function changeConnection(device, operation) {
    let connection = connections.get(device);
    if (!connection) {
        connection = { owner: null, pending: Promise.resolve() };
        connections.set(device, connection);
    }
    const result = connection.pending.then(() => operation(connection)).catch(rethrow);
    connection.pending = result.catch(() => {});
    return result;
}

export function open(handle) {
    const { device } = handle;
    return changeConnection(device, async connection => {
        const opening = !device.opened;
        try {
            if (opening) {
                await device.open();
                connection.owner = handle;
            }
            if (device.configuration === null && device.configurations.length > 0) {
                await device.selectConfiguration(device.configurations[0].configurationValue);
            }
        } catch (e) {
            if (opening && connection.owner === handle) {
                // Keep the original error, even if closing the partially opened device fails.
                try { await closeConnection(device, connection); } catch { }
            }
            throw e;
        }
    });
}

async function closeConnection(device, connection) {
    try {
        if (device.opened) await device.close();
    } catch (e) {
        if (device.opened && e?.name !== "NotFoundError") throw e;
    }
    connection.owner = null;
}

export function close({ device }) {
    return changeConnection(device, connection => closeConnection(device, connection));
}

export function dispose(handle) {
    const { device } = handle;
    return changeConnection(device, async connection => {
        if (connection.owner === handle) {
            await closeConnection(device, connection);
        }
    });
}

export function reset({ device }) {
    return changeConnection(device, () => device.reset());
}

// Returns [interfaceNumber, bulkOutEndpoint, bulkInEndpoint] for the first interface of the
// specified class with a bulk endpoint in each direction, or an empty array.
export function findInterface({ device }, interfaceClass) {
    const configuration = device.configuration;
    if (!configuration) return [];
    for (const usbInterface of configuration.interfaces) {
        const alternate = usbInterface.alternate ?? usbInterface.alternates[0];
        if (!alternate || alternate.interfaceClass !== interfaceClass) continue;
        const bulkOut = alternate.endpoints.find(e => e.type === "bulk" && e.direction === "out");
        const bulkIn = alternate.endpoints.find(e => e.type === "bulk" && e.direction === "in");
        if (bulkOut && bulkIn) {
            return [usbInterface.interfaceNumber, bulkOut.endpointNumber, bulkIn.endpointNumber];
        }
    }
    return [];
}

export function claimInterface({ device }, interfaceNumber) {
    return changeConnection(device, () => device.claimInterface(interfaceNumber));
}

export function releaseInterface({ device }, interfaceNumber) {
    return changeConnection(device, () => device.releaseInterface(interfaceNumber));
}

export async function clearHalt({ device }, direction, endpointNumber) {
    try {
        await device.clearHalt(direction, endpointNumber);
    } catch (e) {
        rethrow(e);
    }
}

function setup(requestType, recipient, request, value, index) {
    return { requestType, recipient, request, value, index };
}

// Transfers return a result object read by the functions below: { status, bytes }.

export async function controlTransferIn({ device }, requestType, recipient, request, value, index, length) {
    try {
        const result = await device.controlTransferIn(setup(requestType, recipient, request, value, index), length);
        return { status: result.status, bytes: toBytes(result.data) };
    } catch (e) {
        rethrow(e);
    }
}

export async function controlTransferOut({ device }, requestType, recipient, request, value, index, data) {
    try {
        const result = data && data.length > 0
            ? await device.controlTransferOut(setup(requestType, recipient, request, value, index), data)
            : await device.controlTransferOut(setup(requestType, recipient, request, value, index));
        return { status: result.status, bytes: null, written: result.bytesWritten };
    } catch (e) {
        rethrow(e);
    }
}

export async function transferIn({ device }, endpointNumber, length) {
    try {
        const result = await device.transferIn(endpointNumber, length);
        return { status: result.status, bytes: toBytes(result.data) };
    } catch (e) {
        rethrow(e);
    }
}

export async function transferOut({ device }, endpointNumber, data) {
    try {
        const result = await device.transferOut(endpointNumber, data);
        return { status: result.status, bytes: null, written: result.bytesWritten };
    } catch (e) {
        rethrow(e);
    }
}

// Copies .NET memory into a JavaScript buffer, since a memory view is valid only during the call
// that receives it and transfers complete later.
export function copyFrom(view) {
    return view.slice();
}

function toBytes(dataView) {
    return dataView ? new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength) : null;
}

export function getStatus(result) {
    return result.status;
}

export function getLength(result) {
    return result.bytes ? result.bytes.length : (result.written ?? 0);
}

export function copyBytes(result, buffer) {
    // buffer is a MemoryView over .NET memory, valid only during this call.
    if (!result.bytes) return 0;
    const count = Math.min(buffer.byteLength, result.bytes.length);
    buffer.set(result.bytes.subarray(0, count));
    return count;
}
