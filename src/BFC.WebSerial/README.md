# BFC.WebSerial

BFC.WebSerial gives .NET 8 and .NET 10 Blazor WebAssembly apps access to serial devices through the browser’s [Web Serial API](https://developer.mozilla.org/docs/Web/API/Web_Serial_API). Each open port exposes a .NET `Stream`.

Install the package in the client project.

```sh
dotnet add package BFC.WebSerial
```

Web Serial requires a secure context such as HTTPS or localhost and is available in supported browsers such as desktop Chrome and Edge. Check `SerialPorts.IsSupported` before offering to connect.

## Connect to a device

Import the JavaScript module in the client’s `Program.cs` before running the host.

```csharp
using BFC.WebSerial;

var host = builder.Build();
await SerialPorts.InitializeAsync();
await host.RunAsync();
```

The library is marked browser-only. In an assembly that runs only in the browser, mark the assembly accordingly.

```csharp
[assembly: System.Runtime.Versioning.SupportedOSPlatform("browser")]
```

Call `RequestPortAsync` from a user gesture, such as a button click. Pass a `WebSerialPortFilter` to restrict the chooser by USB vendor ID and optionally product ID. `GetPortsAsync` lists already-authorized ports without prompting.

```csharp
using BFC.WebSerial;

async Task<int> ExchangeAsync(
    ReadOnlyMemory<byte> command,
    Memory<byte> response,
    CancellationToken cancellationToken)
{
    if (!SerialPorts.IsSupported) return 0;

    await using var port = await SerialPorts.RequestPortAsync();
    if (port is null) return 0;

    await port.OpenAsync(new WebSerialOptions { BaudRate = 115200 });
    await port.BaseStream.WriteAsync(command, cancellationToken);
    return await port.BaseStream.ReadAsync(response, cancellationToken);
}
```

A read can return a partial response. Keep reading if your protocol expects a fixed length or a terminator. To change serial settings, call `CloseAsync` and open the same port again with the new options. Call `ForgetAsync` to revoke the browser’s permission for that port.

## Stream behavior

- Only one nonempty read may be in progress at a time. `ReadAsync` waits for data. A cancelled read leaves arriving bytes for the next call. Synchronous `Read` returns buffered bytes and throws `NotSupportedException` when it would need to wait.
- `WriteAsync` submits one write at a time and waits for the browser to finish it. Cancellation while waiting to submit prevents the write. After submission the method waits for the browser result. Synchronous `Write` throws `NotSupportedException`.
- `FlushAsync` waits for earlier writes and surfaces write failures. Synchronous `Flush` only checks for a write failure already received.
- `CloseAsync` and `DisposeAsync` wait for the browser to close the port. Synchronous stream disposal starts closing the port in the background.
- Browser I/O errors surface as `IOException` with the original browser message.
