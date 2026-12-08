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
    internal int ProcessId;
    internal Task Stopped;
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
    internal async Task Start(string engine,string file,string input,double start,double volume,double speed,bool testing,long wid,bool embedTest,bool smooth=false) {
        if(!File.Exists(engine))throw new FileNotFoundException("缺少相容播放核心，請保留應用旁的 engine 資料夾。",engine);
        if(!File.Exists(file))throw new FileNotFoundException("影片已不存在。",file);
        string name="slowread-"+Guid.NewGuid().ToString("N");
        Volume=volume;Position=start;startPaused=testing;
        var args=new List<string>{"--no-config","--load-scripts=no","--ytdl=no","--idle=no","--keep-open=no","--save-position-on-quit=no","--drag-and-drop=no",
            "--osc=no","--input-default-bindings=no","--input-builtin-bindings=no","--window-dragging=no",
            "--input-ipc-server=\\\\.\\pipe\\"+name,"--input-conf="+input,
            "--hwdec=auto-safe","--cache=yes","--demuxer-max-bytes=128MiB","--demuxer-max-back-bytes=32MiB","--demuxer-readahead-secs=10",
            "--sub-auto=exact","--osd-level=0","--volume="+Number(volume),"--speed="+Number(speed),"--pause=yes"};
        if(IsTransportStream(file)){
            // Joined recordings restart their timestamps; without these the length is
            // reported as ~92000s and playback jumps to the end at the join.
            args.Add("--demuxer-lavf-o=correct_ts_overflow=0");args.Add("--demuxer-lavf-linearize-timestamps=yes");
            // Transport streams can seek to a later keyframe: decode a short lead-in.
            args.Add("--hr-seek-demuxer-offset=3");
            resumeAt=start;resumePending=start>0.5;
        }else args.Add("--start="+Number(start));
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
        int index=1;foreach(string property in new[]{"time-pos","duration","volume","aid","vid","pause"})Send("observe_property",index++,property);
        // Query too: file-loaded can precede the IPC connection for small local files.
        Send("get_property","duration");
        if(resumePending)unpauseAfterResume=!testing;else Send("set_property","pause",testing);
    }
    internal void Send(params object[] command){lock(gate){if(disposed||writer==null)return;try{writer.WriteLine(json.Serialize(new{command=command}));}catch(IOException){}}}
    void Resume(){
        resumePending=false;
        // A joined recording only reveals its full length as it is read. A position
        // beyond the known length would clamp to the end and count as finished.
        if(resumeAt>Duration-1){Position=0;if(Notify!=null)Notify("resume-unreachable");}
        else{resumeTarget=resumeAt;resumeSentAt=DateTime.UtcNow;Send("seek",resumeAt,"absolute+exact");}
        if(unpauseAfterResume)Send("set_property","pause",false);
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
                    else if(Double.TryParse(Convert.ToString(value,CultureInfo.InvariantCulture),NumberStyles.Float,CultureInfo.InvariantCulture,out n)){
                        if(prop=="time-pos"){
                            // Keep reporting the saved position until the resume seek lands.
                            if(resumePending)continue;
                            if(resumeTarget>0){if(Math.Abs(n-resumeTarget)>5&&(DateTime.UtcNow-resumeSentAt).TotalSeconds<3)continue;resumeTarget=0;}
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
        finally{if(!disposed&&Notify!=null)Notify(ended?"ended":"closed");}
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
