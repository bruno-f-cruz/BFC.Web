# BFC.WebUsb

## Initialize in Program.cs

In a Blazor WebAssembly client targeting .NET 8 or .NET 10, initialize the module before running the host. Use a supported browser over HTTPS or localhost.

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
