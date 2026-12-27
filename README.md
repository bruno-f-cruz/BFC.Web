# BFC.Web

Two independent NuGet packages for communicating with hardware from .NET 8 and .NET 10 Blazor WebAssembly apps.

| Package | Use it for |
| --- | --- |
| [BFC.WebSerial](src/BFC.WebSerial) | Reading and writing a serial port through a .NET `Stream`, configuring the port and controlling its signals |
| [BFC.WebUsb](src/BFC.WebUsb) | Claiming USB interfaces and performing control, bulk and interrupt transfers |

Follow the package links for installation and examples. Both APIs require a supporting browser and a secure context such as HTTPS or localhost. Request access from a user action such as a button click.

## Build and test

Install the .NET 10 SDK and Node.js 22.20 or later. From the repository root, run

```sh
dotnet build
node --test tests/*.test.mjs
dotnet pack -c Release
```

The tests simulate browser devices and require no attached hardware. Packages are written to `artifacts/package/release`.
