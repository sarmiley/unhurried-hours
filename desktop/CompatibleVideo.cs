using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

// A private, local decoder session. No shell, network streams or media copies.
internal sealed class CompatibleVideo : IDisposable {
    Process process;
    NamedPipeClientStream pipe;
    StreamWriter writer;
    readonly JavaScriptSerializer json=new JavaScriptSerializer();
    readonly object gate=new object();
    bool disposed,ended;
    // Transport streams resume with a seek after load: --start lands on the wrong
    // keyframe (or fails outright) once timestamps are linearized.
    double resumeAt,resumeTarget;
    bool resumePending,unpauseAfterResume,startPaused;
    DateTime resumeSentAt;
    internal double Position,Duration,Volume;
    internal bool Loaded,HasAudio,HasVideo,Paused=true;
    internal string Failure;
    // FirstFrame: the picture for the starting position is on the panel, so it can be uncovered.
    // Hold: prepared behind the current video, paused until the user switches to it.
    internal bool FirstFrame,Hold,ResumeFailed;
    // The privacy curtain is down: nothing may start or resume playing.
    internal static volatile bool Curtain;
    internal double StartedAt;
    internal bool Smooth;
    internal string Source;
    internal static string ShaderCache;
    internal System.Windows.Forms.Panel Surface;
    bool settled,endReported;
    internal int ProcessId;
    internal Task Stopped;
    // Ready: the decoder is connected. Exited: it went away by itself.
    internal Task Ready;
    internal bool Exited;
    internal Action<string> Notify;
    internal Action<string,string> Input;
    internal static bool IsTransportStream(string file){string e=Path.GetExtension(file).ToLowerInvariant();return e==".ts"||e==".mts"||e==".m2ts";}
    internal static string Quote(string value) {
        var result=new StringBuilder("\"");int slashes=0;
        foreach(char c in value){if(c=='\\'){slashes++;continue;}if(c=='\"'){result.Append('\\',slashes*2+1).Append(c);slashes=0;continue;}result.Append('\\',slashes).Append(c);slashes=0;}
        return result.Append('\\',slashes*2).Append('"').ToString();
    }
    static string Number(double value){return value.ToString(CultureInfo.InvariantCulture);}
    // wid: native window that receives the picture. testing without embedTest decodes without any output.
    internal async Task Start(string engine,string file,string input,double start,double volume,double speed,bool testing,long wid,bool embedTest,bool smooth=false,bool hold=false) {
        if(!File.Exists(engine))throw new FileNotFoundException("缺少相容播放核心，請保留應用旁的 engine 資料夾。",engine);
        if(!File.Exists(file))throw new FileNotFoundException("影片已不存在。",file);
        string name="slowread-"+Guid.NewGuid().ToString("N");
        Volume=volume;Position=start;startPaused=testing;Hold=hold;StartedAt=start;Smooth=smooth;Source=file;
        var args=new List<string>{"--no-config","--load-scripts=no","--ytdl=no","--idle=no","--keep-open=yes","--save-position-on-quit=no","--drag-and-drop=no",
            "--osc=no","--input-default-bindings=no","--input-builtin-bindings=no","--window-dragging=no",
            "--input-ipc-server=\\\\.\\pipe\\"+name,"--input-conf="+input,
            "--hwdec=auto-safe","--cache=yes","--demuxer-max-bytes="+(hold?"24MiB":"128MiB"),"--demuxer-max-back-bytes=96MiB","--demuxer-readahead-secs="+(hold?"2":"20"),
            "--sub-auto=exact","--osd-level=0","--volume="+Number(volume),"--speed="+Number(speed),"--pause=yes"};
        // Compiled picture shaders are kept beside the other program data: written once, then reused.
        if(ShaderCache!=null){args.Add("--gpu-shader-cache=yes");args.Add("--gpu-shader-cache-dir="+ShaderCache);}
        if(IsTransportStream(file)){
            // Joined recordings restart their timestamps; without these the length is
            // reported as ~92000s and playback jumps to the end at the join.
            args.Add("--demuxer-lavf-o=correct_ts_overflow=0");args.Add("--demuxer-lavf-linearize-timestamps=yes");
            // Transport streams can seek to a later keyframe: decode a short lead-in.
            args.Add("--hr-seek-demuxer-offset=3");
            resumeAt=start;resumePending=start>0.5;
        }else{
            args.Add("--start="+Number(start));
            // Files cut into hundreds of parts open in a fraction of the time when the parts are not visited.
            var enough=new System.Threading.CancellationTokenSource(1500);
            var parts=Task.Run(()=>Mp4Cover.InManyParts(file,enough.Token));
            if(await Task.WhenAny(parts,Task.Delay(1500))==parts&&parts.Status==TaskStatus.RanToCompletion&&parts.Result)args.Add("--demuxer-lavf-o=fflags=+ignidx");
            if(disposed)return;
        }
        if(testing&&!embedTest){args.Add("--vo=null");args.Add("--ao=null");args.Add("--force-window=no");}
        else{
            args.Add("--force-window=yes");
            if(embedTest)args.Add("--ao=null");
            if(wid!=0)args.Add("--wid="+wid.ToString(CultureInfo.InvariantCulture));
        }
        // Smooth playback: match frames to the screen refresh instead of an uneven 2/3 cadence.
        if(smooth&&!(testing&&!embedTest)){args.Add("--video-sync=display-resample");args.Add("--interpolation=yes");args.Add("--tscale=oversample");}
        args.Add("--");args.Add(file);
        process=Process.Start(new ProcessStartInfo(engine,String.Join(" ",args.ConvertAll(Quote))){UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Path.GetDirectoryName(engine)});
        ProcessId=process.Id;
        pipe=new NamedPipeClientStream(".",name,PipeDirection.InOut,PipeOptions.Asynchronous);
        var connecting=pipe;
        try { await Task.Run(()=>connecting.Connect(10000)); }
        catch { if(disposed)return;Dispose();throw new IOException("相容播放核心無法連線，檔案可能損壞或無法解碼。"); }
        if(disposed)return;
        writer=new StreamWriter(pipe,new UTF8Encoding(false),4096,true){AutoFlush=true};
        RunReader();
        int index=1;foreach(string property in new[]{"time-pos","duration","volume","aid","vid","pause","seeking","eof-reached"})Send("observe_property",index++,property);
        // Query too: file-loaded can precede the IPC connection for small local files.
        Send("get_property","duration");
        if(resumePending)unpauseAfterResume=!testing;else Send("set_property","pause",testing||Hold||Curtain);
    }
    // A prepared video becomes the current one: normal buffering, current volume and speed, play.
    internal void Release(double start,double volume,double speed){
        Hold=false;Volume=volume;
        Send("set_property","demuxer-max-bytes",128*1024*1024);Send("set_property","demuxer-readahead-secs",20);
        Send("set_property","volume",volume);Send("set_property","speed",speed);
        if(Math.Abs(start-StartedAt)>1.5)Send("seek",start,"absolute+exact");
        Send("set_property","pause",startPaused||Curtain);
    }
    void CheckFirstFrame(){
        if(FirstFrame||!settled||resumePending||resumeTarget>0)return;
        FirstFrame=true;if(Notify!=null)Notify("shown");
    }
    // One key frame scaled down and returned through a pipe; nothing is written to disk.
    internal static byte[] Thumbnail(string engine,string file,System.Threading.CancellationToken cancel,double at){double seconds;return Thumbnail(engine,file,cancel,at,false,out seconds);}
    internal static byte[] Cover(string engine,string file,System.Threading.CancellationToken cancel,out double seconds){
        byte[] image=Thumbnail(engine,file,cancel,-1,false,out seconds);
        // Joined recordings only report a sane length when their timestamps are linearized, and then
        // they cannot start part way in.
        if(IsTransportStream(file)){
            double plain=seconds;byte[] opening=Thumbnail(engine,file,cancel,-1,true,out seconds);image=image??opening;
            if(seconds<=0&&plain<43200)seconds=plain;
        }
        return image;
    }
    // Some MP4 files are cut into hundreds of parts, and the decoder visits every one of them while
    // opening: seconds on a spinning disk. That is only needed for fragmented recordings ("mvex"),
    // whose index continues in the parts. Anything unclear is opened the thorough way.
    static bool IndexIsComplete(string file){
        string e=Path.GetExtension(file).ToLowerInvariant();if(e!=".mp4"&&e!=".m4v"&&e!=".mov")return false;
        try{using(var s=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete,4096)){
            long at=0,end=s.Length;bool inside=false;byte[] head=new byte[16];
            for(int i=0;i<64&&at+8<=end;i++){
                s.Position=at;int got=0,n;while(got<16&&(n=s.Read(head,got,16-got))>0)got+=n;if(got<8)return false;
                long size=((long)head[0]<<24)|((long)head[1]<<16)|((long)head[2]<<8)|head[3];int header=8;
                string type=Encoding.ASCII.GetString(head,4,4);
                if(size==1){if(got<16)return false;size=0;for(int k=8;k<16;k++)size=(size<<8)|head[k];header=16;}else if(size==0)size=end-at;
                if(size<header||size>end-at)return false;
                if(!inside&&type=="moov"){inside=true;end=at+size;at+=header;continue;}
                if(inside&&type=="mvex")return false;
                at+=size;
            }
            return inside&&at==end;
        }}catch(IOException){return false;}catch(UnauthorizedAccessException){return false;}
    }
    static byte[] Thumbnail(string engine,string file,System.Threading.CancellationToken cancel,double at,bool linear,out double seconds){
        seconds=0;
        var args=new List<string>{"--no-config","--load-scripts=no","--ytdl=no","--msg-level=all=no,term-msg=info","--term-playing-msg=length=${=duration}","--no-audio","--sid=no","--hwdec=no","--vd-lavc-threads=2","--cache=no",linear?"--start=0":at<0?"--start=5%":"--start="+Number(at),"--hr-seek=no","--frames=1",
            at<0?"--vf=scale=480:-2":"--vf=scale=360:-2","--of=image2pipe","--ovc=mjpeg","--ovcopts=strict=unofficial","--o=-"};
        if(linear){args.Add("--demuxer-lavf-o=correct_ts_overflow=0");args.Add("--demuxer-lavf-linearize-timestamps=yes");}
        // A sleeping or failing disk must not hold this slot: look briefly, then open the thorough way.
        cancel.ThrowIfCancellationRequested();
        var index=Task.Run(()=>IndexIsComplete(file));
        if(index.Wait(3000,cancel)&&index.Result)args.Add("--demuxer-lavf-o=fflags=+ignidx");
        args.Add("--");args.Add(file);
        cancel.ThrowIfCancellationRequested();
        using(var job=Process.Start(new ProcessStartInfo(engine,String.Join(" ",args.ConvertAll(Quote))){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,WorkingDirectory=Path.GetDirectoryName(engine)}))
        using(var limit=System.Threading.CancellationTokenSource.CreateLinkedTokenSource(cancel)){
            try{job.PriorityClass=ProcessPriorityClass.BelowNormal;}catch{}
            limit.CancelAfter(12000);
            using(limit.Token.Register(()=>{try{job.Kill();}catch{}}))
            using(var buffer=new MemoryStream()){
                job.StandardOutput.BaseStream.CopyTo(buffer);
                // Everything but this one line is silenced, so it always fits in the pipe.
                var length=System.Text.RegularExpressions.Regex.Match(job.StandardError.ReadToEnd(),@"length=([0-9.]+)");job.WaitForExit(2000);
                if(length.Success)Double.TryParse(length.Groups[1].Value,System.Globalization.NumberStyles.Float,System.Globalization.CultureInfo.InvariantCulture,out seconds);
                cancel.ThrowIfCancellationRequested();
                byte[] image=buffer.ToArray();
                return image.Length>500&&image[0]==0xFF&&image[1]==0xD8?image:null;
            }
        }
    }
    internal void Send(params object[] command){lock(gate){if(disposed||writer==null)return;try{writer.WriteLine(json.Serialize(new{command=command}));}catch(IOException){}}}
    bool resumeWaiting,resumeWaited;
    // The first length reported can be a fraction of a second, with the real one right behind it.
    async void WaitForLength(){
        if(resumeWaiting)return;resumeWaiting=true;
        await Task.Delay(1200);
        resumeWaited=true;if(!disposed&&resumePending)Resume();
    }
    // The user chose another place while the length was still being waited for.
    internal void ForgetResume(){
        if(!resumePending)return;
        resumePending=false;if(unpauseAfterResume)Send("set_property","pause",Hold||Curtain);CheckFirstFrame();
    }
    void Resume(){
        if(resumeAt>Duration-1&&!resumeWaited){WaitForLength();return;}
        resumePending=false;
        // A joined recording only reveals its full length as it is read. A position
        // beyond the known length would clamp to the end and count as finished.
        if(resumeAt>Duration-1){Position=0;ResumeFailed=true;if(Notify!=null)Notify("resume-unreachable");}
        else{resumeTarget=resumeAt;resumeSentAt=DateTime.UtcNow;Send("seek",resumeAt,"absolute+exact");}
        if(unpauseAfterResume)Send("set_property","pause",Hold||Curtain);
        CheckFirstFrame();
    }
    static bool Selected(object value){string text=Convert.ToString(value);return text!="no"&&text!="False";}
    async void RunReader(){
        DateTime lastProgress=DateTime.MinValue;
        double lastNotifiedPos=-1000;
        try {using(var reader=new StreamReader(pipe,Encoding.UTF8,false,4096,true)){
            string line;while(!disposed&&(line=await reader.ReadLineAsync())!=null){
                var message=json.Deserialize<Dictionary<string,object>>(line);object value;
                string ev=message.TryGetValue("event",out value)?Convert.ToString(value):"";
                if(ev=="property-change"&&message.TryGetValue("data",out value)&&value!=null){
                    string prop=Convert.ToString(message["name"]);double n;
                    bool urgent=false;
                    if(prop=="aid")HasAudio=Selected(value);
                    else if(prop=="vid")HasVideo=Selected(value);
                    else if(prop=="pause"){Paused=Convert.ToBoolean(value);urgent=true;}
                    // Unavailable until playback starts, then false once the frame is on screen.
                    else if(prop=="seeking"){settled=!Convert.ToBoolean(value);CheckFirstFrame();continue;}
                    // The last picture stays up (keep-open) while the next video takes over.
                    else if(prop=="eof-reached"){if(Convert.ToBoolean(value)&&!endReported&&!resumePending){endReported=ended=true;if(Notify!=null)Notify("ended");}continue;}
                    else if(Double.TryParse(Convert.ToString(value,CultureInfo.InvariantCulture),NumberStyles.Float,CultureInfo.InvariantCulture,out n)){
                        if(prop=="time-pos"){
                            // Keep reporting the saved position until the resume seek lands.
                            if(resumePending)continue;
                            if(resumeTarget>0){if(Math.Abs(n-resumeTarget)>5&&(DateTime.UtcNow-resumeSentAt).TotalSeconds<3)continue;resumeTarget=0;CheckFirstFrame();}
                            Position=n;
                            if(Math.Abs(n-lastNotifiedPos)>1.5)urgent=true;
                        }else if(prop=="duration"){Duration=n;Loaded=n>0;urgent=true;if(resumePending&&n>0)Resume();}
                        else if(prop=="volume"){Volume=n;urgent=true;}
                    }
                    DateTime now=DateTime.UtcNow;
                    if(Notify!=null&&(urgent||(now-lastProgress).TotalMilliseconds>=500)){
                        lastProgress=now;
                        lastNotifiedPos=Position;
                        Notify("progress");
                    }
                }else if(ev=="file-loaded"){Loaded=true;if(Notify!=null)Notify("started");}
                else if(ev=="client-message"&&message.TryGetValue("args",out value)){
                    var list=value as System.Collections.IList;
                    if(list!=null&&list.Count>1&&Input!=null){
                        string kind=Convert.ToString(list[0]);
                        if(kind=="slowread-key")Input("key",Convert.ToString(list[1]));
                        else if(kind=="slowread-mouse")Input("mouse",Convert.ToString(list[1]));
                    }
                }else if(ev=="end-file"){
                    string reason=message.TryGetValue("reason",out value)?Convert.ToString(value):"";
                    ended=reason=="eof";if(reason=="error")Failure="相容核心也無法讀取這部影片，請檢查檔案完整性。";
                }
            }
        }}catch(Exception error){if(!disposed)Failure=error.Message;}
        finally{Exited=true;if(!disposed&&!endReported&&Notify!=null)Notify(ended?"ended":"closed");}
    }
    // Ends the session and returns a task that completes once mpv has released the file.
    internal Task DisposeAsync(){
        lock(gate){
            if(disposed)return Stopped??Task.FromResult(0);
            try{if(writer!=null)writer.WriteLine("{\"command\":[\"quit\"]}");}catch{}
            disposed=true;
            Process proc=process;process=null;
            NamedPipeClientStream stream=pipe;pipe=null;writer=null;
            Stopped=Task.Run(()=>{
                try{if(stream!=null)stream.Dispose();}catch{}
                if(proc!=null){try{if(!proc.HasExited&&!proc.WaitForExit(500)){proc.Kill();proc.WaitForExit(1500);}}catch{}try{proc.Dispose();}catch{}}
            });
            return Stopped;
        }
    }
    public void Dispose(){DisposeAsync().Wait(2500);}
}
