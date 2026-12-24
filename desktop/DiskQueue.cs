using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

// Whatever is read from the video disk ahead of time waits in one line. On a spinning disk one read
// runs at a time, always the nearest one in front of the head: about twice as fast per file as eight
// at once, which only keep the head jumping. An SSD takes four.
internal sealed class DiskQueue {
    // The most wanted kind goes first: what is on screen or under the pointer, then what is close to it,
    // then the rest of the screen, then everything nobody is looking at yet.
    internal const int Shown=0,Near=1,Soon=2,Later=3;
    // A place that counts as right in front of the head, for reads that find out where a file lies.
    internal const long Here=-1;
    sealed class Step{internal int Rank;internal long Place;internal string Tag;internal CancellationToken Cancel;internal Action Run;internal readonly TaskCompletionSource<bool> Done=new TaskCompletionSource<bool>();}
    readonly List<Step> waiting=new List<Step>();
    readonly SemaphoreSlim slots;
    int running;long head;DateTime resume=DateTime.MinValue;
    internal volatile bool Spins=true;

    // slots: whoever moves files takes all of them to be sure that nothing is open.
    internal DiskQueue(SemaphoreSlim slots){this.slots=slots;}

    internal Task Add(int rank,long place,string tag,CancellationToken cancel,Action run){
        var step=new Step{Rank=rank,Place=place,Tag=tag,Cancel=cancel,Run=run};
        lock(waiting){waiting.Add(step);if(running>=(Spins?1:4))return step.Done.Task;running++;}
        Task.Run((Action)Lane);
        return step.Done.Task;
    }
    // What is wanted most has changed: by tag and rank so far, the rank from now on.
    internal void Rerank(Func<string,int,int> rank){lock(waiting)foreach(Step one in waiting)if(one.Tag!=null)one.Rank=rank(one.Tag,one.Rank);}
    // A video is being opened: it gets the disk for itself, at most this long.
    internal void Pause(int milliseconds){lock(waiting)resume=DateTime.UtcNow.AddMilliseconds(milliseconds);}
    internal void Continue(){lock(waiting)resume=DateTime.MinValue;}
    bool Paused{get{lock(waiting)return DateTime.UtcNow<resume;}}
    // Long reads step aside as well, between two pieces.
    internal void Breathe(CancellationToken cancel){while(Paused){cancel.ThrowIfCancellationRequested();Thread.Sleep(8);}cancel.ThrowIfCancellationRequested();}

    long Ahead(Step one){return one.Place==Here?0:one.Place>=head?one.Place-head:one.Place-head+(1L<<60);}
    void Lane(){
        var gone=new List<Step>();
        for(bool more=true;more;){
            Step step=null;gone.Clear();
            lock(waiting){
                for(int i=waiting.Count-1;i>=0;i--)if(waiting[i].Cancel.IsCancellationRequested){gone.Add(waiting[i]);waiting.RemoveAt(i);}
                if(waiting.Count==0||running>(Spins?1:4)){running--;more=false;}
                else if(DateTime.UtcNow>=resume){
                    foreach(Step one in waiting)if(step==null||one.Rank<step.Rank||one.Rank==step.Rank&&Ahead(one)<Ahead(step))step=one;
                    waiting.Remove(step);if(step.Place!=Here)head=step.Place;
                }
            }
            foreach(Step one in gone)one.Done.TrySetCanceled();
            if(step!=null)Do(step);else if(more)Thread.Sleep(8);
        }
    }
    void Do(Step step){
        bool held=false;Exception failure=null;
        try{slots.Wait(step.Cancel);held=true;step.Cancel.ThrowIfCancellationRequested();step.Run();}
        catch(Exception error){failure=error;}
        if(held)slots.Release();
        // Whatever follows this read runs right here, so its next read is in line before another is chosen.
        if(failure==null)step.Done.TrySetResult(true);
        else if(failure is OperationCanceledException)step.Done.TrySetCanceled();
        else step.Done.TrySetException(failure);
    }

    // The cluster a position in a file is stored at; only its order matters, so 0 is fine when unknown.
    internal static long PlaceOf(string file,long offset){
        try{using(var handle=CreateFile(file,0x80,7,IntPtr.Zero,3,0,IntPtr.Zero)){
            if(handle.IsInvalid)return 0;
            long from=offset/4096;var found=new byte[32];int size;
            DeviceIoControl(handle,0x90073,ref from,8,found,found.Length,out size,IntPtr.Zero);
            return size<32?0:Math.Max(0,BitConverter.ToInt64(found,24))+Math.Max(0,from-BitConverter.ToInt64(found,8));
        }}catch(Exception){return 0;}
    }
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern Microsoft.Win32.SafeHandles.SafeFileHandle CreateFile(string name,uint access,uint share,IntPtr security,uint mode,uint flags,IntPtr template);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool DeviceIoControl(Microsoft.Win32.SafeHandles.SafeFileHandle device,uint code,ref long input,int inputSize,byte[] output,int outputSize,out int returned,IntPtr overlapped);
}
