# BFC.Web

BFC.Web lets Blazor WebAssembly apps communicate with hardware connected to the user's computer. Both packages support .NET 8 and .NET 10. Each includes its JavaScript bindings.

| Package | When to use it |
| --- | --- |
| [BFC.WebSerial](src/BFC.WebSerial/README.md) | Your device exposes a serial port and your code reads and writes a .NET `Stream`. |
| [BFC.WebUsb](src/BFC.WebUsb/README.md) | Your code needs direct access to USB interfaces and endpoints. |

## Build and test

Use the .NET 10 SDK and Node.js 22.20 or later. The tests simulate devices.

```sh
dotnet build
node --test tests/*.test.mjs
dotnet pack -c Release
```
