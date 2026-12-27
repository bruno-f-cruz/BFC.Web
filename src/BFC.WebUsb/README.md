# BFC.WebUsb

BFC.WebUsb gives .NET 8 and .NET 10 Blazor WebAssembly apps access to USB devices through the browser [WebUSB API](https://developer.mozilla.org/docs/Web/API/WebUSB_API). It supports device discovery, control transfers, and transfers on bulk and interrupt endpoints.

## Install

```sh
dotnet add package BFC.WebUsb
```

Initialize the library in `Program.cs` before using `UsbDevices`. The NuGet package supplies the JavaScript module as a Blazor static web asset.

```csharp
using BFC.WebUsb;

var host = builder.Build();
await UsbDevices.InitializeAsync();
await host.RunAsync();
```

## Connect and transfer

Call `RequestDeviceAsync` from a user action, such as a button click. Supply your device's USB vendor and product IDs. The browser may remember permission, and `GetDevicesAsync` returns attached devices that already have permission.

```csharp
if (!UsbDevices.IsSupported)
{
    return;
}

await using var device = await UsbDevices.RequestDeviceAsync(new WebUsbDeviceFilter(vendorId, productId));
if (device is null)
{
    return;
}

await device.OpenAsync();
var endpoints = device.FindBulkInterface(interfaceClass: 0xFF)
    ?? throw new InvalidOperationException("The device has no matching bulk interface.");
await device.ClaimInterfaceAsync(endpoints.InterfaceNumber);
var bytesWritten = await device.TransferOutAsync(endpoints.OutEndpoint, command);
var reply = await device.TransferInAsync(endpoints.InEndpoint, 64);
```

Use the interface class and payloads defined by your device's protocol. `OpenAsync` selects the first advertised configuration if the device has no active configuration. `FindBulkInterface` searches the active alternate settings. Endpoint numbers exclude the direction bit.

Dispose every wrapper returned by `RequestDeviceAsync` or `GetDevicesAsync` when you finish with it. Disposing the wrapper that opened a connection closes the device and releases all claimed interfaces. `CloseAsync` also closes the device and leaves the wrapper available to reopen it. Wrappers for the same browser device share its connection, and `IsSameAs` compares that identity.

`UsbAccessException` reports failures to open a device or claim an interface. `UsbStallException` reports a device stall. `ClearHaltAsync` can clear a stalled endpoint when your device protocol calls for recovery. A bulk OUT transfer returns the number of bytes written. A control OUT transfer reports an incomplete write as `IOException`.

WebUSB transfers have no built-in timeout. Use `Task.WaitAsync` to limit how long you wait and close the device to abandon a pending transfer. Closing waits for any pending open or close operation on the same device.

## Browser support

Use a browser with WebUSB support, such as desktop Chrome or Edge, from a secure context such as HTTPS or localhost. Check `UsbDevices.IsSupported` after initialization.

- On Windows, the USB interface generally needs the WinUSB driver.
- On Linux, the user needs permission to access the device node. A udev rule with `TAG+="uaccess"` is one way to grant it.
- On macOS, an interface claimed by a kernel driver may be unavailable to the browser.

## Development

Run `dotnet build` from the repository root and `node --test tests/*.test.mjs` with Node.js 22. The JavaScript tests use simulated browser devices and run the module shipped in the package.
