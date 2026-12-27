# BFC.WebSerial

## Initialize in Program.cs

In a Blazor WebAssembly client targeting .NET 8 or .NET 10, initialize the module before running the host. Use a supported browser over HTTPS or localhost.

```csharp
using BFC.WebSerial;

var host = builder.Build();
await SerialPorts.InitializeAsync();
await host.RunAsync();
```

## Send and receive bytes

Call this from a button click with a serial loopback device set to 115200 baud. Import `BFC.WebSerial` in the component too.

```csharp
async Task ConnectAsync()
{
    if (!SerialPorts.IsSupported) return;

    await using var port = await SerialPorts.RequestPortAsync();
    if (port is null)
        return;

    await port.OpenAsync(new WebSerialOptions { BaudRate = 115200 });

    byte[] payload = [0x00, 0x55, 0xAA, 0xFF];
    var reply = new byte[payload.Length];
    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));

    await port.BaseStream.WriteAsync(payload, timeout.Token);
    await port.BaseStream.ReadExactlyAsync(reply, timeout.Token);
    Console.WriteLine(Convert.ToHexString(reply));
}
```
