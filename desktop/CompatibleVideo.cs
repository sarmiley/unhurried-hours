using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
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
    internal double Position,Duration,Volume;double pace=1;
    internal bool Loaded,HasAudio,HasVideo,Paused=true;
    internal string Failure;
    // FirstFrame: the picture for the starting position is on the panel, so it can be uncovered.
    // Hold: prepared behind the current video, paused until the user switches to it.
    internal bool FirstFrame,Hold,ResumeFailed;
    // The privacy curtain is down: nothing may start or resume playing.
    internal static volatile bool Curtain;
    internal double StartedAt;
    internal bool Smooth,Embedded;
    internal DateTime FirstFrameAt;
    internal string Source;
    internal static string ShaderCache;
    internal System.Windows.Forms.Panel Surface;
    bool settled,endReported;
    internal int ProcessId;
    internal Task Stopped;
    // Booted: the decoder is connected. Ready: it has also been told what to open.
    // Exited: it went away by itself or could not read its file, and is of no further use.
    internal Task Booted,Ready;
    internal bool Exited;
    // Which file the decoder is on. Whatever it still reports about an earlier one is ignored.
    int round,entry=-1,watching;
    bool active;
    // The library file it may still have open: its number in the decoder's list, 0 while that is unknown.
    int held=-1,heldBy;
    internal bool Holding{get{return held>=0;}}
    // Good for another file. Not for ever: whatever a decoder may pile up goes away with it.
    internal bool Reusable{get{return !disposed&&!Exited&&round<60&&Booted!=null&&Booted.Status==TaskStatus.RanToCompletion;}}
    // What is asked for while the file is being opened waits until it is: until then it would be about
    // the file before, or be undone by the settings this one starts with.
    readonly List<Action> later=new List<Action>();bool opened;
    internal void WhenLoaded(Action act){if(opened)act();else later.Add(act);}
    static readonly string[] Watched={"time-pos","duration","volume","aid","vid","pause","seeking","eof-reached"};
    internal Action<string> Notify;
    internal Action<string,string> Input;
    internal static bool IsTransportStream(string file){string e=Path.GetExtension(file).ToLowerInvariant();return e==".ts"||e==".mts"||e==".m2ts";}
    internal static string Quote(string value) {
        var result=new StringBuilder("\"");int slashes=0;
        foreach(char c in value){if(c=='\\'){slashes++;continue;}if(c=='\"'){result.Append('\\',slashes*2+1).Append(c);slashes=0;continue;}result.Append('\\',slashes).Append(c);slashes=0;}
        return result.Append('\\',slashes*2).Append('"').ToString();
    }
    static string Number(double value){return value.ToString(CultureInfo.InvariantCulture);}
    // Three black frames and as much silence. A decoder that is kept waiting opens this first: that starts
    // the sound device and the video hardware, which otherwise takes longer than opening the film itself.
    const string Blank="GkXfo6NChoEBQveBAULygQRC84EIQoKIbWF0cm9za2FCh4EEQoWBAhhTgGcBAAAAAAAF0xFNm3TAv4TXx+zqTbuLU6uEFUmpZlOsgaFNu4tTq4QWVK5rU6yB8U27jFOrhBJUw2dTrIIB/027jFOrhB"+
        "xTu2tTrIIFt+wBAAAAAAAAUwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFUmpZsu/hE/0QUMq"+
        "17GDD0JATYCNTGF2ZjYzLjE4LjEwMFdBjUxhdmY2My4xOC4xMDBzpJD6Zp4GBhARYuuPtOwTWMnURImIQF1AAAAAAAAWVK5rQQi/hCjxTo6uAQAAAAAAAH7XgQFzxYjRABKvF7IHS5yBACK1nIN1bm"+
        "SIgQCGj1ZfTVBFRzQvSVNPL0FWQ4OBAeCSsIIBALqBkFWwiFWxgQZVuYEBVe6BAOwBAAAAAAAAAgAAY6KpAULADP/hABpnQsAM2gQE7AWoEBAyAAADAAIAAXcAHihVQAEABGjOD8iuAQAAAAAAAHLX"+
        "gQJzxYh9CV9rSx+0I5yBACK1nIN1bmSIgQCGhkFfRkxBQ4OBAiPjg4QFuNgA4ZGfgQK1iEDncAAAAAAAYmSBEFXugQBjoqpmTGFDgAAAIhIAEgAAAA4AAA4LuALwAAASAPnevj8HvmhTO/ApXj0rpo"+
        "oSVMNnQJO/hHjxXt1zc6BjwIBnyJpFo4dFTkNPREVSRIeNTGF2ZjYzLjE4LjEwMHNzsmPAi2PFiNEAEq8XsgdLZ8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMC4wNjcwMDAwMDAAc3OyY8CLY8WIfQlf"+
        "a0sftCNnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjExNzAwMDAwMAAfQ7Z1Qxm/hCPHBALngQCjQteBAACAAAACUgYF//9O3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NSByMzIyMyAwND"+
        "gwY2IwIC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyNSAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTAgcmVmPTEg"+
        "ZGVibG9jaz0wOjA6MCBhbmFseXNlPTA6MCBtZT1kaWEgc3VibWU9MCBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0wIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MCA4eD"+
        "hkY3Q9MCBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0wIHRocmVhZHM9MSBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90aHJlYWRzPTAgbnI9MCBk"+
        "ZWNpbWF0ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTAgd2VpZ2h0cD0wIGtleWludD0zMCBrZXlpbnRfbWluPTMgc2NlbmVjdXQ9MC"+
        "BpbnRyYV9yZWZyZXNoPTAgcmM9Y3JmIG1idHJlZT0wIGNyZj0yMy4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTAAgAAAAHlliIQ6JigACQLJ"+
        "ycnJycnJycnJycnJycnXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXgo5"+
        "KCABWA//haGADWAAAAAAAABmajj4EAIQAAAAAHQZogKoBIwKOPgQBDAAAAAAdBmkAugEjAHFO7a5e/hGgYxAe7j7OBALeK94EB8YICmPCBCQ==";
    // Starting the decoder takes several times longer than opening a file with it. So it is started ahead
    // of time without one (Boot) and told later what to open (Load). A file that nobody ended up
    // watching simply makes way for the next one.
    // wid: native window that receives the picture. testing without embedTest decodes without any output.
    internal Task Boot(string engine,string input,bool testing,long wid,bool embedTest,bool waiting=false){return Booted=Ready=Connect(engine,input,testing,wid,embedTest,waiting);}
    async Task Connect(string engine,string input,bool testing,long wid,bool embedTest,bool waiting){
        if(!File.Exists(engine))throw new FileNotFoundException("缺少相容播放核心，請保留應用旁的 engine 資料夾。",engine);
        string name="slowread-"+Guid.NewGuid().ToString("N");
        startPaused=testing;
        var args=new List<string>{"--no-config","--load-scripts=no","--ytdl=no","--idle=yes","--keep-open=yes","--save-position-on-quit=no","--drag-and-drop=no",
            "--osc=no","--input-default-bindings=no","--input-builtin-bindings=no","--window-dragging=no",
            // Windows never lets go of a decoder that registered itself for the media keys, even after it ends.
            "--media-controls=no",
            "--input-ipc-server=\\\\.\\pipe\\"+name,"--input-conf="+input,
            "--hwdec=auto-safe","--cache=yes","--demuxer-max-back-bytes=96MiB",
            "--sub-auto=exact","--osd-level=0","--pause=yes","--tscale=oversample",
            // The sound device stays open from one file to the next. Asked for one rate, it does so for
            // all of them; mono and surround still get it opened their own way, by the decoder itself.
            "--gapless-audio=weak","--audio-samplerate=48000"};
        // Compiled picture shaders are kept beside the other program data: written once, then reused.
        if(ShaderCache!=null){args.Add("--gpu-shader-cache=yes");args.Add("--gpu-shader-cache-dir="+ShaderCache);}
        if(testing&&!embedTest){args.Add("--vo=null");args.Add("--ao=null");args.Add("--force-window=no");}
        else{
            args.Add("--force-window=yes");
            if(embedTest)args.Add("--ao=null");
            if(wid!=0)args.Add("--wid="+wid.ToString(CultureInfo.InvariantCulture));
        }
        string line=String.Join(" ",args.ConvertAll(Quote));
        var started=await Task.Run(()=>{
            var one=Process.Start(new ProcessStartInfo(engine,line){UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Path.GetDirectoryName(engine)});
            Leash.Hold(one);return one;
        });
        // Given up while it was starting: nobody else knows about this process.
        if(disposed){try{started.Kill();}catch{}started.Dispose();return;}
        process=started;ProcessId=started.Id;
        pipe=new NamedPipeClientStream(".",name,PipeDirection.InOut,PipeOptions.Asynchronous);
        var connecting=pipe;
        try { await Task.Run(()=>connecting.Connect(10000)); }
        catch { if(disposed)return;Dispose();throw new IOException("相容播放核心無法連線，請再開啟一次。"); }
        if(disposed)return;
        writer=new StreamWriter(pipe,new UTF8Encoding(false),4096,true){AutoFlush=true};
        RunReader();
        if(waiting&&wid!=0&&(!testing||embedTest))OpenBlank();
    }
    void OpenBlank(){Write(new{command=new Dictionary<string,object>{{"name","loadfile"},{"url","hex://"+BitConverter.ToString(Convert.FromBase64String(Blank)).Replace("-","")},{"flags","replace"},{"options",new Dictionary<string,object>{{"pause","yes"}}}}});}
    void Forget(){
        active=opened=false;entry=-1;later.Clear();
        for(int i=0;watching>0&&i<Watched.Length;i++)Send("unobserve_property",watching*16+i);
        watching=0;
    }
    // Lets go of the file but keeps everything else open, ready for the next one.
    internal void Unload(){
        round++;Forget();
        Notify=null;Input=null;Source=null;Hold=Loaded=FirstFrame=resumePending=false;
        OpenBlank();
    }
    internal async Task Start(string engine,string file,string input,double start,double volume,double speed,bool testing,long wid,bool embedTest,bool smooth=false,bool hold=false) {
        await Boot(engine,input,testing,wid,embedTest);
        await Load(file,start,volume,speed,smooth,hold);
    }
    internal Task Load(string file,double start,double volume,double speed,bool smooth=false,bool hold=false){return Ready=Open(file,start,volume,speed,smooth,hold);}
    async Task Open(string file,double start,double volume,double speed,bool smooth,bool hold){
        int mine=++round;Forget();
        Volume=volume;pace=speed;Position=StartedAt=start;Hold=hold;Smooth=smooth;Source=file;Duration=0;Failure=null;Paused=true;
        Loaded=HasAudio=HasVideo=FirstFrame=ResumeFailed=settled=ended=endReported=false;
        resumePending=unpauseAfterResume=resumeWaiting=resumeWaited=false;resumeAt=resumeTarget=0;
        if(!File.Exists(file))throw new FileNotFoundException("影片已不存在。",file);
        var options=new Dictionary<string,object>();
        if(IsTransportStream(file)){
            // Joined recordings restart their timestamps; without these the length is
            // reported as ~92000s and playback jumps to the end at the join.
            options["demuxer-lavf-o"]="correct_ts_overflow=0";options["demuxer-lavf-linearize-timestamps"]="yes";
            // Transport streams can seek to a later keyframe: decode a short lead-in.
            options["hr-seek-demuxer-offset"]="3";
            resumeAt=start;resumePending=start>0.5;
        }else{
            options["start"]=Number(start);
            // Files cut into hundreds of parts open in a fraction of the time when the parts are not visited.
            var enough=new System.Threading.CancellationTokenSource(1500);
            var parts=Task.Run(()=>Mp4Cover.InManyParts(file,enough.Token));
            if(await Task.WhenAny(parts,Task.Delay(1500))==parts&&parts.Status==TaskStatus.RanToCompletion&&parts.Result)options["demuxer-lavf-o"]="fflags=+ignidx";
        }
        if(Booted!=null)await Booted;
        if(disposed||mine!=round)return;
        if(Exited)throw new IOException(Failure??"相容播放核心已中斷，請再開啟一次。");
        unpauseAfterResume=resumePending&&!startPaused;
        // Paused until told otherwise, so that whatever is still open does not start to play first.
        options["pause"]=startPaused||Hold||Curtain||resumePending?"yes":"no";
        // By now it may have been taken over, with another volume and speed.
        Buffer();Send("set_property","volume",Volume);Send("set_property","speed",pace);
        // Smooth playback: match frames to the screen refresh instead of an uneven 2/3 cadence.
        Send("set_property","video-sync",smooth?"display-resample":"audio");Send("set_property","interpolation",smooth);
        var load=new Dictionary<string,object>{{"name","loadfile"},{"url",file},{"flags","replace"},{"options",options}};
        held=0;heldBy=mine;
        Write(new Dictionary<string,object>{{"command",load},{"request_id",mine}});
    }
    void Buffer(){Send("set_property","demuxer-max-bytes",(Hold?24:128)*1024*1024);Send("set_property","demuxer-readahead-secs",Hold?2:20);}
    // A prepared video becomes the current one: normal buffering, current volume and speed, play.
    internal void Release(double start,double volume,double speed){
        Hold=false;Volume=volume;pace=speed;Buffer();
        WhenLoaded(()=>{
            Send("set_property","volume",volume);Send("set_property","speed",speed);
            if(Math.Abs(start-StartedAt)>1.5)Send("seek",start,"absolute+exact");
            Send("set_property","pause",startPaused||Curtain);
        });
    }
    void CheckFirstFrame(){
        if(FirstFrame||!settled||resumePending||resumeTarget>0)return;
        FirstFrame=true;FirstFrameAt=DateTime.UtcNow;if(Notify!=null)Notify("shown");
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
        var args=new List<string>{"--no-config","--load-scripts=no","--ytdl=no","--msg-level=all=no,term-msg=info","--term-playing-msg=length=${=duration}","--media-controls=no","--no-audio","--sid=no","--hwdec=no","--vd-lavc-threads=2","--cache=no",linear?"--start=0":at<0?"--start=5%":"--start="+Number(at),"--hr-seek=no","--frames=1",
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
    internal void Send(params object[] command){Write(new{command=command});}
    void Write(object message){lock(gate){if(disposed||writer==null)return;try{writer.WriteLine(json.Serialize(message));}catch(IOException){}}}
    bool resumeWaiting,resumeWaited;
    // The first length reported can be a fraction of a second, with the real one right behind it.
    async void WaitForLength(){
        if(resumeWaiting)return;resumeWaiting=true;int mine=round;
        await Task.Delay(1200);
        if(disposed||mine!=round)return;
        resumeWaited=true;if(resumePending)Resume();
    }
    // A recording is paused by itself until it has got to the saved place. What the user wants counts from there.
    internal void TogglePause(){if(resumePending)unpauseAfterResume=!unpauseAfterResume;else Send("cycle","pause");}
    internal void Pause(){if(resumePending)unpauseAfterResume=false;else Send("set_property","pause",true);}
    // A step forward or back counts from the saved place as well.
    internal void Step(double seconds){if(resumePending)resumeAt=Math.Max(0,resumeAt+seconds);else Send("seek",seconds,"relative+exact");}
    // The user chose another place while the length was still being waited for.
    internal void ForgetResume(){
        if(!resumePending)return;
        resumePending=false;if(unpauseAfterResume)WhenLoaded(()=>Send("set_property","pause",Hold||Curtain));CheckFirstFrame();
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
    static int Number(Dictionary<string,object> message,string key){object value;int n;return message!=null&&message.TryGetValue(key,out value)&&Int32.TryParse(Convert.ToString(value,CultureInfo.InvariantCulture),out n)?n:-1;}
    void Over(){if(Exited)return;Exited=true;if(!disposed&&!endReported&&Notify!=null)Notify(ended?"ended":"closed");}
    static bool Selected(object value){string text=Convert.ToString(value);return text!="no"&&text!="False";}
    async void RunReader(){
        DateTime lastProgress=DateTime.MinValue;
        double lastNotifiedPos=-1000;
        try {using(var reader=new StreamReader(pipe,Encoding.UTF8,false,4096,true)){
            string line;while(!disposed&&(line=await reader.ReadLineAsync())!=null){
                var message=json.Deserialize<Dictionary<string,object>>(line);object value;
                string ev=message.TryGetValue("event",out value)?Convert.ToString(value):"";
                if(ev==""){
                    // The answer to loadfile comes before anything about the file itself.
                    int asked=Number(message,"request_id"),id=message.TryGetValue("data",out value)?Number(value as Dictionary<string,object>,"playlist_entry_id"):-1;
                    if(held==0&&asked==heldBy)held=id;
                    if(round>0&&asked==round){
                        entry=id;
                        if(entry<0){Failure="相容核心也無法讀取這部影片，請檢查檔案完整性。";Over();}
                    }
                }else if(ev=="start-file"){
                    if(active||entry<0||Number(message,"playlist_entry_id")!=entry)continue;
                    active=true;watching=round;
                    for(int i=0;i<Watched.Length;i++)Send("observe_property",round*16+i,Watched[i]);
                }else if(ev=="property-change"){
                    if(!active||Number(message,"id")/16!=round||!message.TryGetValue("data",out value)||value==null)continue;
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
                }else if(ev=="file-loaded"){
                    if(!active)continue;
                    Loaded=opened=true;var asked=later.ToArray();later.Clear();foreach(var act in asked)act();
                    if(Curtain)Send("set_property","pause",true);
                    // Some recordings never tell how long they are; do not wait for that for ever.
                    if(resumePending&&Duration<=0)WaitForLength();
                    if(Notify!=null)Notify("started");
                }
                else if(ev=="client-message"&&message.TryGetValue("args",out value)){
                    var list=value as System.Collections.IList;
                    if(list!=null&&list.Count>1&&Input!=null){
                        string kind=Convert.ToString(list[0]);
                        if(kind=="slowread-key")Input("key",Convert.ToString(list[1]));
                        else if(kind=="slowread-mouse")Input("mouse",Convert.ToString(list[1]));
                    }
                }else if(ev=="end-file"){
                    if(held>0&&Number(message,"playlist_entry_id")==held)held=-1;
                    // The decoder itself waits for the next file, so the end of this one is said here.
                    if(!active||Number(message,"playlist_entry_id")!=entry)continue;
                    string reason=message.TryGetValue("reason",out value)?Convert.ToString(value):"";
                    ended=reason=="eof";if(reason=="error")Failure="相容核心也無法讀取這部影片，請檢查檔案完整性。";
                    Over();
                }
            }
        }}catch(Exception error){if(!disposed)Failure=error.Message;}
        finally{Over();}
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
    // Decoders go away with the program, however it ends: Windows closes the job and everything in it.
    static class Leash{
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr security,string name);
        [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job,int kind,IntPtr info,int size);
        [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
        static readonly IntPtr Job=Create();
        static IntPtr Create(){
            int size=IntPtr.Size==8?144:112;IntPtr info=Marshal.AllocHGlobal(size);
            try{
                for(int i=0;i<size;i+=4)Marshal.WriteInt32(info,i,0);
                Marshal.WriteInt32(info,16,0x2000); // kill on close
                IntPtr job=CreateJobObject(IntPtr.Zero,null);
                return job!=IntPtr.Zero&&SetInformationJobObject(job,9,info,size)?job:IntPtr.Zero;
            }catch{return IntPtr.Zero;}finally{Marshal.FreeHGlobal(info);}
        }
        internal static void Hold(Process one){try{if(Job!=IntPtr.Zero)AssignProcessToJobObject(Job,one.Handle);}catch{}}
    }
}
