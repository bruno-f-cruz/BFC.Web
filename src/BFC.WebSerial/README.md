# BFC.WebSerial

BFC.WebSerial lets a Blazor WebAssembly app communicate with serial devices through the browser's [Web Serial API](https://developer.mozilla.org/docs/Web/API/Web_Serial_API). You can configure the baud rate, control signals such as DTR and RTS, and pass the port's `BaseStream` to existing .NET code that reads and writes bytes asynchronously.

## Install

In your .NET 8 or .NET 10 client project, run

```sh
dotnet add package BFC.WebSerial
```

## Initialize in Program.cs

Add the namespace import and initialize the module before calling `RunAsync`.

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

## Port access

Use a browser that supports Web Serial, such as desktop Chrome or Edge, over HTTPS or localhost. Call `RequestPortAsync` from a user action. It returns `null` if the user dismisses the chooser. Pass a `WebSerialPortFilter` to narrow the list by USB vendor and product IDs.

`GetPortsAsync` lists previously authorized ports. To change settings, call `CloseAsync` and reopen the port. Call `ForgetAsync` to revoke access.

## Stream behavior

- Only one nonempty read may be in progress at a time. `ReadAsync` waits for data. A cancelled read leaves arriving bytes for the next call. Synchronous `Read` returns buffered bytes and throws `NotSupportedException` when it would need to wait.
- `WriteAsync` submits one write at a time and waits for the browser to finish it. Cancellation while waiting to submit prevents the write. After submission the method waits for the browser result. Synchronous `Write` throws `NotSupportedException`.
- `FlushAsync` waits for earlier writes and surfaces write failures. Synchronous `Flush` only checks for a write failure already received.
- `CloseAsync` and `DisposeAsync` wait for the browser to close the port. Synchronous stream disposal starts closing the port in the background.
- Browser I/O errors surface as `IOException` with the original browser message.
