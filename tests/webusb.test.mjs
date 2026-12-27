import assert from 'node:assert/strict';
import test from 'node:test';
import * as webUsb from '../src/BFC.WebUsb/wwwroot/bfc-webusb.js';

function setNavigator(t, navigator) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navigator });
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, 'navigator', previous);
        else delete globalThis.navigator;
    });
}

function createDevice(overrides = {}) {
    return {
        vendorId: 0x1234,
        productId: 0x5678,
        serialNumber: 'serial',
        opened: false,
        configuration: null,
        configurations: [{ configurationValue: 7, interfaces: [] }],
        async open() { this.opened = true; },
        async selectConfiguration(value) {
            this.configuration = this.configurations.find(configuration => configuration.configurationValue === value);
            assert.ok(this.configuration);
        },
        async close() { this.opened = false; },
        ...overrides,
    };
}

async function discover(t, device) {
    setNavigator(t, { usb: { async getDevices() { return [device]; } } });
    return webUsb.getDeviceAt(await webUsb.getDevices(), 0);
}

test('reports browser support and the preferred platform', t => {
    setNavigator(t, { platform: 'Win32', userAgentData: { platform: 'Windows' }, usb: {} });
    assert.equal(webUsb.isSupported(), true);
    assert.equal(webUsb.getPlatform(), 'Windows');
    globalThis.navigator.usb = undefined;
    assert.equal(webUsb.isSupported(), false);
});

test('passes chooser filters and treats only NotFoundError as no selection', async t => {
    const device = createDevice();
    const options = [];
    setNavigator(t, { usb: { async requestDevice(option) {
        options.push(option);
        switch (options.length) {
            case 1: return device;
            case 2: throw new DOMException('No selection', 'NotFoundError');
            default: throw new DOMException('Requires a click', 'SecurityError');
        }
    } } });
    const handle = await webUsb.requestDevice('[{"vendorId":4660,"productId":22136}]');
    assert.equal(webUsb.getVendorId(handle), 0x1234);
    assert.equal(webUsb.getProductId(handle), 0x5678);
    assert.equal(webUsb.getSerialNumber(handle), 'serial');
    assert.equal(webUsb.getProductName(handle), null);
    assert.equal(await webUsb.requestDevice(), null);
    await assert.rejects(webUsb.requestDevice(), /SecurityError: Requires a click/);
    assert.deepEqual(options, [{ filters: [{ vendorId: 4660, productId: 22136 }] }, { filters: [] }, { filters: [] }]);
});

test('discovers independent handles for the same browser USB device', async t => {
    const device = createDevice();
    const first = await discover(t, device);
    const devices = await webUsb.getDevices();
    const second = webUsb.getDeviceAt(devices, 0);
    assert.equal(webUsb.getDeviceCount(devices), 1);
    assert.notEqual(first, second);
    assert.equal(webUsb.isSameDevice(first, second), true);

    await webUsb.open(first);
    await webUsb.open(second);
    assert.equal(device.configuration.configurationValue, 7);
    await webUsb.dispose(second);
    assert.equal(webUsb.isOpened(first), true);
    await webUsb.dispose(first);
    assert.equal(webUsb.isOpened(second), false);
});

test('closes a partially opened device after configuration fails and allows retry', async t => {
    const device = createDevice({
        async selectConfiguration(value) {
            if (!this.failed) {
                this.failed = true;
                throw new DOMException('Device refused the configuration', 'NetworkError');
            }
            this.configuration = this.configurations.find(configuration => configuration.configurationValue === value);
        },
    });
    const handle = await discover(t, device);
    await assert.rejects(webUsb.open(handle), /NetworkError: Device refused the configuration/);
    assert.equal(device.opened, false);
    await webUsb.open(handle);
    assert.equal(device.opened, true);
    assert.equal(device.configuration.configurationValue, 7);
});

test('queues a close requested during open and permits reopening afterward', async t => {
    const openGate = Promise.withResolvers();
    const device = createDevice({ async open() {
        await openGate.promise;
        this.opened = true;
    } });
    const handle = await discover(t, device);
    const open = webUsb.open(handle);
    const close = webUsb.close(handle);
    openGate.resolve();
    await Promise.all([open, close]);
    assert.equal(device.opened, false);
    await webUsb.open(handle);
    assert.equal(device.opened, true);
});

test('surfaces a close error while the device remains open and allows retry', async t => {
    const device = createDevice({ async close() {
        if (!this.failed) {
            this.failed = true;
            throw new DOMException('Device is busy', 'InvalidStateError');
        }
        this.opened = false;
    } });
    const handle = await discover(t, device);
    await webUsb.open(handle);
    await assert.rejects(webUsb.close(handle), /InvalidStateError: Device is busy/);
    await webUsb.close(handle);
    await webUsb.close(handle);
    assert.equal(device.opened, false);
});

for (const operation of ['claimInterface', 'releaseInterface', 'reset']) {
    test(`waits for a pending ${operation} before disposing the device`, async t => {
        const started = Promise.withResolvers();
        const finish = Promise.withResolvers();
        let changingState = false;
        const device = createDevice({
            async [operation]() {
                changingState = true;
                started.resolve();
                await finish.promise;
                changingState = false;
            },
            async close() {
                if (changingState) throw new DOMException('Device is busy', 'InvalidStateError');
                this.opened = false;
            },
        });
        const handle = await discover(t, device);
        await webUsb.open(handle);
        const pending = webUsb[operation](handle, 1);
        await started.promise;

        const disposed = webUsb.dispose(handle);
        await Promise.resolve();
        finish.resolve();
        await Promise.all([pending, disposed]);
        assert.equal(device.opened, false);
    });
}

test('retries disposal after the browser fails to close the device', async t => {
    let closeAttempts = 0;
    const device = createDevice({
        async close() {
            if (++closeAttempts === 1) throw new DOMException('Device is busy', 'InvalidStateError');
            this.opened = false;
        },
    });
    const handle = await discover(t, device);
    await webUsb.open(handle);
    await assert.rejects(webUsb.dispose(handle), /InvalidStateError: Device is busy/);
    assert.equal(device.opened, true);
    await webUsb.dispose(handle);
    await webUsb.dispose(handle);
    assert.equal(device.opened, false);
    assert.equal(closeAttempts, 2);
});

test('finds both bulk endpoint directions in the requested active interface class', async t => {
    const first = { type: 'bulk', direction: 'out', endpointNumber: 2 };
    const second = { type: 'bulk', direction: 'in', endpointNumber: 3 };
    const interfaces = [
        { interfaceNumber: 1, alternate: { interfaceClass: 0xff, endpoints: [first] } },
        { interfaceNumber: 2, alternate: { interfaceClass: 0x03, endpoints: [first, second] } },
        { interfaceNumber: 3, alternate: { interfaceClass: 0xff, endpoints: [first, second] } },
    ];
    const handle = await discover(t, createDevice({ configuration: { interfaces } }));
    assert.deepEqual(webUsb.findInterface(handle, 0xff), [3, 2, 3]);
    assert.deepEqual(webUsb.findInterface(handle, 0x02), []);
});

test('preserves transfer statuses, DataView offsets, and partial write counts', async t => {
    const view = new DataView(Uint8Array.of(99, 10, 20, 99).buffer, 1, 2);
    const handle = await discover(t, createDevice({
        async transferIn(endpoint, length) {
            assert.equal(endpoint, 3);
            assert.equal(length, 10);
            return { status: 'ok', data: view };
        },
        async transferOut(endpoint, data) {
            assert.equal(endpoint, 2);
            assert.deepEqual(data, Uint8Array.of(1, 2, 3));
            return { status: 'ok', bytesWritten: 2 };
        },
        async controlTransferIn(setup, length) {
            assert.deepEqual(setup, { requestType: 'vendor', recipient: 'device', request: 1, value: 2, index: 3 });
            assert.equal(length, 4);
            return { status: 'stall', data: null };
        },
    }));
    const read = await webUsb.transferIn(handle, 3, 10);
    const buffer = new Uint8Array(3);
    assert.equal(webUsb.getLength(read), 2);
    assert.equal(webUsb.copyBytes(read, buffer), 2);
    assert.deepEqual(buffer, Uint8Array.of(10, 20, 0));

    const source = Uint8Array.of(1, 2, 3);
    const payload = webUsb.copyFrom(source);
    source[0] = 99;
    const write = await webUsb.transferOut(handle, 2, payload);
    assert.equal(webUsb.getStatus(write), 'ok');
    assert.equal(webUsb.getLength(write), 2);

    const stalled = await webUsb.controlTransferIn(handle, 'vendor', 'device', 1, 2, 3, 4);
    assert.equal(webUsb.getStatus(stalled), 'stall');
    assert.equal(webUsb.getLength(stalled), 0);
});

test('omits the data argument for a control OUT request without a payload', async t => {
    const calls = [];
    const handle = await discover(t, createDevice({
        async controlTransferOut(...args) {
            calls.push(args);
            return { status: 'ok', bytesWritten: args[1]?.length ?? 0 };
        },
    }));
    const setup = { requestType: 'class', recipient: 'interface', request: 1, value: 2, index: 3 };
    const noData = await webUsb.controlTransferOut(handle, 'class', 'interface', 1, 2, 3, null);
    const payload = Uint8Array.of(4, 5);
    const withData = await webUsb.controlTransferOut(handle, 'class', 'interface', 1, 2, 3, payload);
    assert.deepEqual(calls, [[setup], [setup, payload]]);
    assert.equal(webUsb.getLength(noData), 0);
    assert.equal(webUsb.getLength(withData), 2);
});
