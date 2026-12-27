using System.Runtime.InteropServices;
using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;

namespace BFC.WebSerial;

[SupportedOSPlatform("browser")]
sealed class WebSerialStream : Stream
{
    readonly WebSerialPort owner;
    readonly JSObject handle;
    readonly SemaphoreSlim writes = new(1);
    Task? pendingRead;
    Task? close;
    IOException? writeError;
    bool reading;
    bool disposed;

    internal WebSerialStream(WebSerialPort owner, JSObject handle)
    {
        this.owner = owner;
        this.handle = handle;
    }

    public override bool CanRead => !disposed;

    public override bool CanWrite => !disposed;

    public override bool CanSeek => false;

    public override long Length => throw new NotSupportedException();

    public override long Position
    {
        get => throw new NotSupportedException();
        set => throw new NotSupportedException();
    }

    public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        cancellationToken.ThrowIfCancellationRequested();
        if (buffer.IsEmpty) return 0;
        EnsureNoPendingRead();
        reading = true;
        try
        {
            while (!disposed)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var count = Interop.Take(handle, buffer.Span);
                if (count >= 0) return count;

                // Share one browser wait after cancellation so arriving bytes and errors stay available.
                if (pendingRead is null || pendingRead.IsCompleted)
                {
                    pendingRead = Interop.WaitForDataAsync(handle);
                }
                await pendingRead.WaitAsync(cancellationToken);
            }

            cancellationToken.ThrowIfCancellationRequested();
            return 0;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            if (pendingRead is not null) _ = ObserveCompletionAsync(pendingRead);
            throw;
        }
        catch (JSException ex)
        {
            throw new IOException($"The port failed to read data. {ex.Message}", ex);
        }
        finally
        {
            reading = false;
        }
    }

    public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
    {
        ValidateBufferArguments(buffer, offset, count);
        return ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();
    }

    public override int Read(Span<byte> buffer)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        if (buffer.IsEmpty) return 0;
        EnsureNoPendingRead();
        try
        {
            var count = Interop.Take(handle, buffer);
            if (count < 0)
            {
                throw new NotSupportedException(
                    "No data has arrived, and the browser cannot block while waiting for it. Use ReadAsync instead.");
            }
            return count;
        }
        catch (JSException ex)
        {
            throw new IOException($"The port failed to read data. {ex.Message}", ex);
        }
    }

    void EnsureNoPendingRead()
    {
        if (reading) throw new InvalidOperationException("A serial read is already in progress.");
    }

    public override int Read(byte[] buffer, int offset, int count)
    {
        ValidateBufferArguments(buffer, offset, count);
        return Read(buffer.AsSpan(offset, count));
    }

    public override void Write(ReadOnlySpan<byte> buffer)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        throw new NotSupportedException("The browser cannot block waiting for serial writes. Use WriteAsync instead.");
    }

    Task SubmitWrite(ReadOnlySpan<byte> buffer)
    {
        // The browser copies the bytes before this call returns and never writes to them.
        var span = MemoryMarshal.CreateSpan(ref MemoryMarshal.GetReference(buffer), buffer.Length);
        Interop.Write(handle, span);
        return Interop.GetLastWriteAsync(handle);
    }

    public override void Write(byte[] buffer, int offset, int count)
    {
        ValidateBufferArguments(buffer, offset, count);
        Write(buffer.AsSpan(offset, count));
    }

    public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        cancellationToken.ThrowIfCancellationRequested();
        if (buffer.IsEmpty) return;

        await writes.WaitAsync(cancellationToken);
        try
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            cancellationToken.ThrowIfCancellationRequested();
            if (writeError is not null) throw writeError;
            await SubmitWrite(buffer.Span);
        }
        catch (JSException ex)
        {
            writeError = new IOException($"The port failed to write data. {ex.Message}", ex);
            throw writeError;
        }
        finally
        {
            writes.Release();
        }
    }

    public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
    {
        ValidateBufferArguments(buffer, offset, count);
        return WriteAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();
    }

    public override void Flush()
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        if (writeError is not null) throw writeError;
    }

    public override async Task FlushAsync(CancellationToken cancellationToken)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        await writes.WaitAsync(cancellationToken);
        try
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            cancellationToken.ThrowIfCancellationRequested();
            if (writeError is not null) throw writeError;
        }
        finally
        {
            writes.Release();
        }
    }

    internal void Detach() => disposed = true;

    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

    public override void SetLength(long value) => throw new NotSupportedException();

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            // Synchronous disposal cannot wait for the browser to release the port.
            _ = ObserveCompletionAsync(StartClose());
        }
        base.Dispose(disposing);
    }

    public override async ValueTask DisposeAsync()
    {
        await StartClose();
        GC.SuppressFinalize(this);
    }

    Task StartClose()
    {
        disposed = true;
        return close ??= owner.CloseAsync(this);
    }

    static async Task ObserveCompletionAsync(Task operation) =>
        await operation.ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
}
