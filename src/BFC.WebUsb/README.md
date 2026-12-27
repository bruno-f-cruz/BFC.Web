# BFC.WebUsb

BFC.WebUsb lets a Blazor WebAssembly app communicate directly with USB devices through the browser's [WebUSB API](https://developer.mozilla.org/docs/Web/API/WebUSB_API). You can select a device by vendor and product ID, claim an interface, and exchange binary data using control, bulk or interrupt transfers.

## Install

In your .NET 8 or .NET 10 client project, run

```sh
dotnet add package BFC.WebUsb
```

## Initialize in Program.cs

Add the namespace import and initialize the module before calling `RunAsync`.

```csharp
using BFC.WebUsb;

var host = builder.Build();
await UsbDevices.InitializeAsync();
await host.RunAsync();
```

## Send and receive bytes

Call this from a button click with the vendor and product IDs of a device that echoes data over a vendor-specific bulk interface. Import `BFC.WebUsb` in the component too.

```csharp
async Task ConnectAsync(ushort vendorId, ushort productId)
{
    if (!UsbDevices.IsSupported) return;

    await using var device = await UsbDevices.RequestDeviceAsync(
        new WebUsbDeviceFilter(vendorId, productId));
    if (device is null)
        return;

    await device.OpenAsync();
    var endpoints = device.FindBulkInterface(interfaceClass: 0xFF)
        ?? throw new InvalidOperationException("No vendor-specific bulk interface found.");
    await device.ClaimInterfaceAsync(endpoints.InterfaceNumber);

    byte[] payload = [0x00, 0x55, 0xAA, 0xFF];
    var timeout = TimeSpan.FromSeconds(2);
    var written = await device.TransferOutAsync(endpoints.OutEndpoint, payload).WaitAsync(timeout);
    if (written != payload.Length)
        throw new IOException($"Sent {written} of {payload.Length} bytes.");

    var reply = await device.TransferInAsync(endpoints.InEndpoint, payload.Length).WaitAsync(timeout);
    Console.WriteLine(Convert.ToHexString(reply));
}
```

## Device access and transfers

Call `RequestDeviceAsync` from a user action. It returns `null` if the user dismisses the chooser. Use `GetDevicesAsync` to list connected devices that the user has already authorized.

Use the interface class and payloads defined by your device's protocol. `OpenAsync` selects the first advertised configuration if the device has no active configuration. `FindBulkInterface` searches the active alternate settings. Endpoint numbers exclude the direction bit.

Dispose every wrapper returned by `RequestDeviceAsync` or `GetDevicesAsync` when you finish with it. Disposing the wrapper that opened a connection closes the device and releases all claimed interfaces. `CloseAsync` also closes the device and leaves the wrapper available to reopen it. Wrappers for the same browser device share its connection, and `IsSameAs` compares that identity.

`UsbAccessException` reports failures to open a device or claim an interface. `UsbStallException` reports a device stall. `ClearHaltAsync` can clear a stalled endpoint when your device protocol calls for recovery. A bulk OUT transfer returns the number of bytes written. A control OUT transfer reports an incomplete write as `IOException`.

WebUSB transfers have no built-in timeout. Use `Task.WaitAsync` to limit how long you wait and close the device to abandon a pending transfer. Closing waits for any pending open or close operation on the same device.

## Browser support

Use a browser with WebUSB support, such as desktop Chrome or Edge, from a secure context such as HTTPS or localhost. Check `UsbDevices.IsSupported` after initialization.

- On Windows, the USB interface generally needs the WinUSB driver.
- On Linux, the user needs permission to access the device node. A udev rule with `TAG+="uaccess"` is one way to grant it.
- On macOS, an interface claimed by a kernel driver may be unavailable to the browser.
