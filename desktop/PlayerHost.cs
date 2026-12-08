using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("慢讀隨映")]
[assembly: AssemblyProduct("慢讀隨映")]
[assembly: AssemblyDescription("本機漫畫、小說閱讀與影片播放")]

internal static class Program {
#if SHARE_EDITION
    internal const bool ShareEdition=true;
#else
    internal const bool ShareEdition=false;
#endif
    internal static string DataRoot;
    internal static string TestRoot;
    internal static string BenchmarkRoot;
    internal static bool BenchmarkVideo; internal static bool JpegTest; internal static bool NovelTest;
    internal static bool OperationsTest;
    internal static bool ArchiveContinuationTest;
    internal static bool ArchiveCopyTest; internal static bool ArchiveFailTest;
    internal static string ArchiveRootOverride;
    internal static bool DataRootGiven;
    internal static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SetCurrentProcessExplicitAppUserModelID(string value);
    [STAThread] static int Main(string[] args) {
        try {
            DataRoot = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "播放器資料");
            for (int i=0;i<args.Length;i++) {
                if(args[i]=="--self-test-archive-next"){OperationsTest=true;ArchiveContinuationTest=true;}
                else if(args[i]=="--self-test-actions")OperationsTest=true;
                else if (args[i]=="--self-test" && i+1<args.Length) TestRoot=Path.GetFullPath(args[++i]);
                else if(args[i]=="--benchmark-library" && i+1<args.Length) BenchmarkRoot=Path.GetFullPath(args[++i]);
                else if(args[i]=="--benchmark-video") BenchmarkVideo=true; else if(args[i]=="--self-test-jpeg") JpegTest=true; else if(args[i]=="--self-test-novel") NovelTest=true;
                else if(args[i]=="--self-test-archive-copy")ArchiveCopyTest=true;
                else if(args[i]=="--self-test-archive-fail")ArchiveFailTest=true;
                else if(args[i]=="--archive-root" && i+1<args.Length) ArchiveRootOverride=Path.GetFullPath(args[++i]);
                else if (args[i]=="--data-root" && i+1<args.Length) {DataRoot=Path.GetFullPath(args[++i]);DataRootGiven=true;}
            }
            Directory.CreateDirectory(DataRoot);
            if(TestRoot!=null) Directory.CreateDirectory(TestRoot);
            SetCurrentProcessExplicitAppUserModelID("UnhurriedHours.Player");
            AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs e) {
                string name = new AssemblyName(e.Name).Name;
                if(name=="Microsoft.Web.WebView2.Core" || name=="Microsoft.Web.WebView2.WinForms") return Assembly.Load(Resource(name+".dll"));
                return null;
            };
            Run(); return Environment.ExitCode;
        } catch(Exception error) {
            string message=error.ToString();
            if(TestRoot!=null) File.WriteAllText(Path.Combine(TestRoot,"bootstrap-error.txt"),message,Encoding.UTF8);
            else MessageBox.Show("無法啟動慢讀隨映。\n"+error.Message,"慢讀隨映",MessageBoxButtons.OK,MessageBoxIcon.Error);
            return 1;
        }
    }
    [MethodImpl(MethodImplOptions.NoInlining)] static void Run() {
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new PlayerWindow());
    }
    internal static byte[] Resource(string name) {
        using(Stream source=Assembly.GetExecutingAssembly().GetManifestResourceStream(name)) {
            if(source==null) throw new FileNotFoundException("缺少內嵌資源："+name);
            using(var buffer=new MemoryStream()) {source.CopyTo(buffer);return buffer.ToArray();}
        }
    }
    internal static byte[] OptionalResource(string name) {
        return Assembly.GetExecutingAssembly().GetManifestResourceInfo(name)==null?null:Resource(name);
    }
    internal static void WriteAtomic(string path,string text) {
        string temp=path+".tmp";File.WriteAllText(temp,text,Encoding.UTF8);
        if(File.Exists(path))File.Replace(temp,path,path+".bak_previous");else File.Move(temp,path);
    }
    internal static void Materialize(string resource,string path) {
        byte[] bytes=Resource(resource);
        var info=new FileInfo(path);
        if(info.Exists && info.Length==bytes.Length) {
            using(var sha=SHA256.Create()) {
                if(Convert.ToBase64String(sha.ComputeHash(File.ReadAllBytes(path)))==Convert.ToBase64String(sha.ComputeHash(bytes))) return;
            }
        }
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        File.WriteAllBytes(path,bytes);
    }
}

internal sealed class PlayerWindow : Form {
    const string Origin="https://player.localhost/";
    readonly WebView2 web = new WebView2();
    CoreWebView2Environment environment;
    readonly Label status = new Label();
    bool closing, testing, full, testStarted;
    Rectangle normalBounds;
    FormWindowState normalState;
    string uiFolder;
    readonly Dictionary<string,object> results=new Dictionary<string,object>();
    readonly Stopwatch startup=Stopwatch.StartNew();
    Dictionary<string,string> roots=new Dictionary<string,string>();
    CompatibleVideo compatibleVideo;
    string compatibleSession;
    static readonly HashSet<string> MediaExtensions=new HashSet<string>(StringComparer.OrdinalIgnoreCase){".jpg",".jpeg",".png",".webp",".gif",".avif",".bmp",".svg",".mp4",".m4v",".webm",".mov",".mkv",".avi",".wmv",".ts",".m2ts",".mts",".mpg",".mpeg",".flv",".vob",".ogv",".3gp"};
    static readonly HashSet<string> VideoExtensions=new HashSet<string>(StringComparer.OrdinalIgnoreCase){".mp4",".m4v",".webm",".mov",".mkv",".avi",".wmv",".ts",".m2ts",".mts",".mpg",".mpeg",".flv",".vob",".ogv",".3gp"};
    readonly Dictionary<string,string> rootKeys=new Dictionary<string,string>();
    readonly Dictionary<string,System.Collections.Concurrent.ConcurrentDictionary<string,bool>> verifiedDirs=new Dictionary<string,System.Collections.Concurrent.ConcurrentDictionary<string,bool>>();
    // The mpv picture lives in this panel, above the web view and sized to its stage.
    readonly Panel videoSurface=new Panel();
    string surfaceSession;Rectangle surfaceBounds;bool surfaceVisible,embedTest,inputWritten;
    Task videoStopping=Task.FromResult(0);
    DateTime lastMouseMove=DateTime.MinValue;
    string archiveRoot;
    readonly System.Threading.CancellationTokenSource closingCopy=new System.Threading.CancellationTokenSource();
    Task copying=Task.FromResult(0);
    readonly Dictionary<string,DirectoryScan> directoryScans=new Dictionary<string,DirectoryScan>();
    readonly Dictionary<string,Dictionary<string,string>> selectedFiles=new Dictionary<string,Dictionary<string,string>>();
    readonly System.Collections.Generic.HashSet<string> mutations=new System.Collections.Generic.HashSet<string>();
    string ArchiveSettingsFile {get{return Path.Combine(Program.DataRoot,"archive-settings.json");}}
    string TestArchiveRoot {get{return Program.ArchiveRootOverride??Path.Combine(Program.TestRoot,"fixtures","封存");}}
    void LoadArchiveSettings(){
        if(testing){archiveRoot=TestArchiveRoot;return;}
        try{
            // Optional local defaults are applied once; the share edition embeds none.
            byte[] preset=File.Exists(ArchiveSettingsFile)?null:Program.OptionalResource("personal-defaults.json");
            if(preset!=null)Program.WriteAtomic(ArchiveSettingsFile,Encoding.UTF8.GetString(preset).TrimStart('\uFEFF'));
        }catch{}
        try{
            if(!File.Exists(ArchiveSettingsFile))return;
            object value;var settings=Program.Json.Deserialize<Dictionary<string,object>>(File.ReadAllText(ArchiveSettingsFile,Encoding.UTF8));
            string path=settings.TryGetValue("archiveRoot",out value)?Convert.ToString(value):null;
            archiveRoot=String.IsNullOrWhiteSpace(path)?null:Path.GetFullPath(path).TrimEnd('\\');
        }catch{archiveRoot=null;}
    }
    void SaveArchiveRoot(string path){
        // A self-test without its own data root must not touch the real settings.
        if(!testing||Program.DataRootGiven)Program.WriteAtomic(ArchiveSettingsFile,Program.Json.Serialize(new{version=1,archiveRoot=path??""}));
        archiveRoot=path;
    }
    void PostArchiveSettings(string request,bool cancelled,string error){
        var cross=new Dictionary<string,bool>();
        foreach(string kind in new[]{"comic","video","novel"}){string root;cross[kind]=archiveRoot!=null&&roots.TryGetValue(kind,out root)&&!MediaFileActions.SameVolume(root,archiveRoot);}
        Post(new{action="archive-settings",requestId=request,path=archiveRoot,available=archiveRoot!=null&&Directory.Exists(archiveRoot),crossVolume=cross,cancelled=cancelled,error=error});
    }
    void ChooseArchiveFolder(Dictionary<string,object> message){
        string request=message.ContainsKey("requestId")?Convert.ToString(message["requestId"]):null;
        string folder=testing?TestArchiveRoot:NativeFolderPicker.Pick(Handle,"選擇封存資料夾",archiveRoot!=null&&Directory.Exists(archiveRoot)?archiveRoot:null);
        if(folder==null){PostArchiveSettings(request,true,null);return;}
        try{
            folder=MediaFileActions.ValidateArchiveRoot(folder,roots.Values);
            SaveArchiveRoot(folder);
        }catch(Exception error){PostArchiveSettings(request,false,error.Message);return;}
        PostArchiveSettings(request,false,null);
        // Rescanning under an open reader would replace its items, so the page asks to skip it.
        if(!(message.ContainsKey("deferRescan")&&message["deferRescan"] is bool&&(bool)message["deferRescan"]))
            foreach(var pair in new List<KeyValuePair<string,string>>(roots))
                if(Directory.Exists(pair.Value)&&MediaFileActions.Within(folder,pair.Value))SendDirectory(pair.Value,pair.Key,false);
    }
    void Post(object message){if(!closing&&web.CoreWebView2!=null)web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(message));}
    static string ComputeRootKey(string path){using(var sha=SHA256.Create())return Convert.ToBase64String(sha.ComputeHash(Encoding.UTF8.GetBytes(Path.GetFullPath(path).ToUpperInvariant())));}
    string RootKey(string kind,string path){string cached;if(rootKeys.TryGetValue(kind,out cached))return cached;cached=ComputeRootKey(path);rootKeys[kind]=cached;return cached;}
    System.Collections.Concurrent.ConcurrentDictionary<string,bool> VerifiedDirCache(string kind){System.Collections.Concurrent.ConcurrentDictionary<string,bool> map;if(!verifiedDirs.TryGetValue(kind,out map)){map=new System.Collections.Concurrent.ConcurrentDictionary<string,bool>(StringComparer.OrdinalIgnoreCase);verifiedDirs[kind]=map;}return map;}
    public PlayerWindow() {
        testing=Program.TestRoot!=null;
        try {string file=Path.Combine(Program.DataRoot,"library-roots.json");if(File.Exists(file))roots=Program.Json.Deserialize<Dictionary<string,string>>(File.ReadAllText(file,Encoding.UTF8));}catch{}
        Text="慢讀隨映"; BackColor=Color.FromArgb(17,17,19);
        ClientSize=new Size(1500,920);MinimumSize=new Size(760,560);StartPosition=FormStartPosition.CenterScreen;
        try {Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);} catch {}
        if(testing) {StartPosition=FormStartPosition.Manual;Location=new Point(30000,30000);ShowInTaskbar=false;}
        status.Text="正在開啟慢讀隨映…";status.ForeColor=Color.Gainsboro;status.Dock=DockStyle.Fill;status.TextAlign=ContentAlignment.MiddleCenter;status.Font=new Font("Microsoft JhengHei UI",12);
        Controls.Add(status);web.Dock=DockStyle.Fill;web.DefaultBackgroundColor=BackColor;Controls.Add(web);web.Visible=false;
        videoSurface.BackColor=Color.Black;videoSurface.Visible=false;videoSurface.TabStop=false;Controls.Add(videoSurface);videoSurface.BringToFront();
        LoadArchiveSettings();
        Shown+=async delegate { await Initialize(); };
        bool closeReady=false;
        FormClosing+=async delegate(object sender,FormClosingEventArgs e) {
            if(closing){if(!closeReady)e.Cancel=true;return;}
            closing=true;closingCopy.Cancel();
            if(compatibleVideo!=null)compatibleVideo.Dispose();videoSurface.Visible=false;
            foreach(var scan in directoryScans.Values)scan.Dispose();
            // Let a cancelled cross-volume copy remove its staging folder. Never block this
            // thread for it: the copy may be waiting here for its Recycle Bin step.
            if(copying.IsCompleted||e.CloseReason==CloseReason.WindowsShutDown){closeReady=true;return;}
            e.Cancel=true;Hide();
            await Task.WhenAny(copying,Task.Delay(5000));
            closeReady=true;Close();
        };
        FormClosed+=delegate {web.Dispose();};
    }
    async Task Initialize() {
        try {
            string runtime=Path.Combine(Program.DataRoot,"runtime-1.0.4370.26");
            uiFolder=Path.Combine(Program.DataRoot,"ui");
            await Task.Run(()=>{
                Program.Materialize("WebView2Loader.dll",Path.Combine(runtime,"WebView2Loader.dll"));
                Program.Materialize("index.html",Path.Combine(uiFolder,"index.html"));
                Program.Materialize("WebView2-LICENSE.txt",Path.Combine(runtime,"LICENSE.txt"));
                Program.Materialize("WebView2-NOTICE.txt",Path.Combine(runtime,"NOTICE.txt"));
            });
            if(closing)return;
            CoreWebView2Environment.SetLoaderDllFolderPath(runtime);
            var options=new CoreWebView2EnvironmentOptions();
            options.AdditionalBrowserArguments="--disk-cache-size=16777216 --media-cache-size=16777216"+(testing?" --mute-audio":"");
            environment=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Program.DataRoot,"profile"),options);
            if(closing)return;
            await web.EnsureCoreWebView2Async(environment);
            var core=web.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled=false;core.Settings.AreDevToolsEnabled=false;
            core.Settings.IsStatusBarEnabled=false;core.Settings.IsPasswordAutosaveEnabled=false;core.Settings.IsGeneralAutofillEnabled=false;
            core.SetVirtualHostNameToFolderMapping("player.localhost",uiFolder,CoreWebView2HostResourceAccessKind.Deny);
            core.NavigationStarting+=delegate(object sender,CoreWebView2NavigationStartingEventArgs e) {
                if(!e.Uri.StartsWith(Origin,StringComparison.OrdinalIgnoreCase)) e.Cancel=true;
            };
            core.NewWindowRequested+=delegate(object sender,CoreWebView2NewWindowRequestedEventArgs e) {
                e.Handled=true;Uri uri;
                if(e.IsUserInitiated && Uri.TryCreate(e.Uri,UriKind.Absolute,out uri) && uri.Scheme=="https") Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true});
            };
            core.ContainsFullScreenElementChanged+=delegate {SetFullscreen(core.ContainsFullScreenElement);};
            core.WebMessageReceived+=OnMessage;
            if(Program.BenchmarkRoot!=null)await core.AddScriptToExecuteOnDocumentCreatedAsync("window.__libraryMetadataTest=true;");
            core.ProcessFailed+=delegate(object sender,CoreWebView2ProcessFailedEventArgs e) {
                if(closing)return;
                status.Text="播放視窗已中斷，請關閉後重新開啟。\n"+e.ProcessFailedKind;status.Visible=true;status.BringToFront();
            };
            core.NavigationCompleted+=async delegate(object sender,CoreWebView2NavigationCompletedEventArgs e) {
                if(!e.IsSuccess) {Fail(new Exception("畫面載入失敗："+e.WebErrorStatus));return;}
                web.Visible=true;status.Visible=false;
                if(testing && !testStarted) {testStarted=true;if(Program.JpegTest)await JpegSelfTest();else if(Program.NovelTest)await NovelSelfTest();else if(Program.BenchmarkRoot!=null)await Benchmark();else if(Program.ArchiveCopyTest||Program.ArchiveFailTest)await ArchiveCopySelfTest();else if(Program.OperationsTest)await FileActionSelfTest();else await SelfTest();}
            };
            core.Navigate(Origin+"index.html");
        } catch(Exception error) {Fail(error);}
    }
    void Fail(Exception error) {
        if(testing) {File.WriteAllText(Path.Combine(Program.TestRoot,"error.txt"),error.ToString(),Encoding.UTF8);Environment.ExitCode=1;Close();}
        else {status.Text="無法開啟慢讀隨映。\n"+error.Message+"\n請確認 Microsoft Edge WebView2 執行環境可用。";status.Visible=true;status.BringToFront();}
    }
    bool Trusted {get {return web.CoreWebView2!=null && web.CoreWebView2.Source==Origin+"index.html";}}
    async void OnMessage(object sender,CoreWebView2WebMessageReceivedEventArgs e) {
        if(!Trusted || e.Source!=Origin+"index.html")return;
        try {
            var message=Program.Json.Deserialize<Dictionary<string,object>>(e.WebMessageAsJson);
            object action;if(!message.TryGetValue("action",out action))return;
            object value;string requestedKind=message.TryGetValue("kind",out value)?Convert.ToString(value):"";string kind=requestedKind=="video"?"video":requestedKind=="novel"?"novel":"comic";
            if((string)action=="scan-ack"||(string)action=="stop-native-scan"){
                DirectoryScan scan;if(directoryScans.TryGetValue(kind,out scan)&&message.ContainsKey("scanId")&&scan.Id==Convert.ToString(message["scanId"])){if((string)action=="scan-ack")scan.Acknowledge();else scan.Dispose();}return;
            }
            if((string)action=="read-media"){ReadMedia(message,kind);return;}
            if((string)action=="play-compatible-video"){await StartCompatibleVideo(message);return;}
            if((string)action=="stop-compatible-video"){if(message.ContainsKey("session")&&Convert.ToString(message["session"])==compatibleSession)StopCompatibleVideo();return;}
            if((string)action=="compatible-video-rect"){SetSurfaceRect(message);return;}
            if((string)action=="compatible-video-command"){CompatibleCommand(message);return;}
            if((string)action=="toggle-host-fullscreen"){SetFullscreen(message.ContainsKey("value")&&message["value"] is bool?(bool)message["value"]:!full);Post(new{action="host-fullscreen",value=full});return;}
            if((string)action=="get-archive-settings"){PostArchiveSettings(message.ContainsKey("requestId")?Convert.ToString(message["requestId"]):null,false,null);return;}
            if((string)action=="choose-archive-folder"){ChooseArchiveFolder(message);return;}
            if((string)action=="clear-archive-folder"){SaveArchiveRoot(null);PostArchiveSettings(message.ContainsKey("requestId")?Convert.ToString(message["requestId"]):null,false,null);return;}
            if((string)action=="archive-item"||(string)action=="delete-item"){await Mutate(message,kind,(string)action);return;}
            if((string)action=="choose-folder") {
                string folder=null;
                if(testing) folder=Program.BenchmarkRoot??Path.Combine(Program.TestRoot,"fixtures");
                else {string previous;roots.TryGetValue(kind,out previous);folder=NativeFolderPicker.Pick(Handle,kind=="comic"?"選擇漫畫資料夾":kind=="novel"?"選擇小說資料夾":"選擇影片資料夾",previous);}
                if(folder!=null) SendDirectory(folder,kind);
            } else if((string)action=="choose-files") {
                string[] files=null;
                if(testing)files=new[]{Path.Combine(Program.TestRoot,"fixture.mp4")};
                else using(var picker=new OpenFileDialog()) {picker.Title=kind=="novel"?"選擇小說檔案":"選擇本機圖片或影片";picker.Multiselect=true;picker.Filter=kind=="novel"?"小說（TXT、Word、EPUB）|*.txt;*.docx;*.epub|所有檔案|*.*":"圖片與影片|*.jpg;*.jpeg;*.png;*.webp;*.gif;*.avif;*.bmp;*.svg;*.mp4;*.m4v;*.webm;*.mov;*.mkv;*.avi;*.wmv;*.ts;*.m2ts;*.mts;*.mpg;*.mpeg;*.flv;*.vob;*.ogv;*.3gp|所有檔案|*.*";if(picker.ShowDialog(this)==DialogResult.OK)files=picker.FileNames;}
                if(files!=null)SendFiles(files,kind);
            }else if((string)action=="restore-library"){
                string folder;if(!testing&&roots.TryGetValue(kind,out folder)&&Directory.Exists(folder))SendDirectory(folder,kind,false);
            }else if((string)action=="open-path"){
                object path;if(!message.TryGetValue("path",out path))return;string folder=Path.GetFullPath(Convert.ToString(path).Trim().Trim('"'));
                if(!Directory.Exists(folder)){web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new{action="native-path-missing",kind=kind,path=Convert.ToString(path).Trim().Trim((char)34)}));return;}SendDirectory(folder,kind);
            }
        }catch(Exception error){if(testing)Fail(error);else web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new{action="native-error",message=error.Message}));}
    }
    void ReadMedia(Dictionary<string,object> message,string kind){
        string request=Convert.ToString(message["requestId"]);
        string root;
        if(!roots.TryGetValue(kind,out root)||!message.ContainsKey("rootKey")||Convert.ToString(message["rootKey"])!=RootKey(kind,root)){
            web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new{action="native-file-result",requestId=request,success=false,message="書庫已切換，請重新開啟圖片。"}));
            return;
        }
        string relative=Convert.ToString(message["path"]);
        string ext=Path.GetExtension(relative);
        if(String.IsNullOrEmpty(ext)||!(kind=="novel"?DirectoryScan.NovelExtensions:MediaExtensions).Contains(ext)){
            web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new{action="native-file-result",requestId=request,success=false,message="不是支援的媒體檔案。"}));
            return;
        }
        var dirCache=VerifiedDirCache(kind);
        Task.Run(()=>{
            string source=null,err=null;
            try{
                source=MediaFileActions.Resolve(root,relative,dirCache);
                var attrs=File.GetAttributes(source);
                if((attrs&FileAttributes.Directory)!=0)throw new IOException("檔案已不存在，正在更新書庫清單。");
            }catch(FileNotFoundException){err="檔案已不存在，正在更新書庫清單。";}
            catch(DirectoryNotFoundException){err="檔案已不存在，正在更新書庫清單。";}
            catch(Exception error){err=error.Message;}
            if(closing||IsDisposed)return;
            try{BeginInvoke((Action)delegate{
                if(closing||web.CoreWebView2==null)return;
                if(err!=null){web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new{action="native-file-result",requestId=request,success=false,message=err}));return;}
                try{
                    var handle=environment.CreateWebFileSystemFileHandle(source,CoreWebView2FileSystemHandlePermission.ReadOnly);
                    web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new{action="native-file-result",requestId=request,success=true}),new List<object>{handle});
                }catch(Exception error){web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new{action="native-file-result",requestId=request,success=false,message=error.Message}));}
            });}catch(InvalidOperationException){}
        });
    }
    static double Bounded(Dictionary<string,object> message,string key,double fallback,double min,double max){object value;double n;if(!message.TryGetValue(key,out value)||!Double.TryParse(Convert.ToString(value,System.Globalization.CultureInfo.InvariantCulture),System.Globalization.NumberStyles.Float,System.Globalization.CultureInfo.InvariantCulture,out n)||Double.IsNaN(n)||Double.IsInfinity(n))return fallback;return Math.Max(min,Math.Min(max,n));}
    void StopCompatibleVideo(){
        var old=compatibleVideo;compatibleVideo=null;compatibleSession=null;
        if(old!=null)videoStopping=Task.WhenAll(videoStopping,old.DisposeAsync());
        HideSurface();
    }
    void HideSurface(){
        if(!videoSurface.Visible)return;
        videoSurface.Visible=false;web.Focus();
    }
    void SetSurfaceRect(Dictionary<string,object> message){
        string session=message.ContainsKey("session")?Convert.ToString(message["session"]):null;
        if(session==null)return;
        double dpr=Bounded(message,"dpr",1,.25,8);
        // The first rect arrives just before play, so remember it until that session exists.
        surfaceSession=session;
        surfaceBounds=new Rectangle((int)Math.Round(Bounded(message,"x",0,-20000,20000)*dpr),(int)Math.Round(Bounded(message,"y",0,-20000,20000)*dpr),(int)Math.Round(Bounded(message,"width",0,0,20000)*dpr),(int)Math.Round(Bounded(message,"height",0,0,20000)*dpr));
        surfaceVisible=message.ContainsKey("visible")&&message["visible"] is bool&&(bool)message["visible"];
        ApplySurface();
    }
    void ApplySurface(){
        if(compatibleVideo==null||surfaceSession!=compatibleSession)return;
        bool show=surfaceVisible&&surfaceBounds.Width>0&&surfaceBounds.Height>0;
        if(show){videoSurface.Bounds=surfaceBounds;videoSurface.Visible=true;videoSurface.BringToFront();}
        else HideSurface();
    }
    void CompatibleCommand(Dictionary<string,object> message){
        var player=compatibleVideo;
        if(player==null||!message.ContainsKey("session")||Convert.ToString(message["session"])!=compatibleSession||!message.ContainsKey("command"))return;
        string command=Convert.ToString(message["command"]);
        if(command=="toggle-pause"){player.Send("cycle","pause");return;}
        double value=Bounded(message,"value",Double.MinValue,-86400000,86400000);
        if(value==Double.MinValue)return;
        if(command=="seek-relative")player.Send("seek",Math.Max(-600,Math.Min(600,value)),"relative+exact");
        else if(command=="seek-absolute")player.Send("seek",Math.Max(0,player.Duration>0?Math.Min(player.Duration,value):value),"absolute+exact");
        else if(command=="volume")player.Send("set_property","volume",Math.Max(0,Math.Min(100,value)));
        else if(command=="speed")player.Send("set_property","speed",Math.Max(.25,Math.Min(4,value)));
    }
    // Every key and click on the picture goes back to the page, which owns the behaviour.
    const string CompatibleInput="s script-message slowread-key KeyS\nS script-message slowread-key KeyS\nRIGHT repeatable script-message slowread-key ArrowRight\nLEFT repeatable script-message slowread-key ArrowLeft\nUP script-message slowread-key ArrowUp\nDOWN script-message slowread-key ArrowDown\nSPACE script-message slowread-key Space\nENTER script-message slowread-key Enter\nKP_ENTER script-message slowread-key NumpadEnter\nESC script-message slowread-key Escape\nF11 script-message slowread-key F11\nMBTN_BACK script-message slowread-key BrowserBack\nMBTN_LEFT script-message slowread-mouse click\nMBTN_LEFT_DBL script-message slowread-mouse dblclick\nMOUSE_MOVE script-message slowread-mouse move\nWHEEL_UP ignore\nWHEEL_DOWN ignore\n";
    async Task StartCompatibleVideo(Dictionary<string,object> message){
        string session=Convert.ToString(message["session"]);
        try{
            string path=Convert.ToString(message["path"]),key=Convert.ToString(message["rootKey"]),source;
            Dictionary<string,string> picked;
            if(String.IsNullOrEmpty(key)&&selectedFiles.TryGetValue("video",out picked)&&picked.TryGetValue(path,out source)){}
            else {string root;if(!roots.TryGetValue("video",out root)||key!=RootKey("video",root))throw new IOException("片庫已切換，請重新選取影片。");source=MediaFileActions.Resolve(root,path,VerifiedDirCache("video"));}
            string ext=Path.GetExtension(source);
            if(!File.Exists(source)||String.IsNullOrEmpty(ext)||!VideoExtensions.Contains(ext))throw new IOException("不是支援的本機影片。");
            StopCompatibleVideo();
            compatibleSession=session;var player=new CompatibleVideo();compatibleVideo=player;
            string controls=Path.Combine(Program.DataRoot,"compatible-input.conf");
            if(!inputWritten||!File.Exists(controls)){File.WriteAllText(controls,CompatibleInput,new UTF8Encoding(false));inputWritten=true;}
            player.Notify=ev=>{if(closing||IsDisposed)return;try{BeginInvoke((Action)delegate{
                if(compatibleVideo!=player||closing)return;
                Post(new{action="compatible-video-state",session=session,@event=ev,time=player.Position,duration=player.Duration,volume=player.Volume,paused=player.Paused,message=player.Failure});
                if(ev=="closed"||ev=="ended")StopCompatibleVideo();
            });}catch(InvalidOperationException){}};
            player.Input=(type,value)=>{if(closing||IsDisposed)return;try{BeginInvoke((Action)delegate{
                if(compatibleVideo!=player||closing)return;
                if(type=="mouse"&&value=="move"){if((DateTime.UtcNow-lastMouseMove).TotalMilliseconds<150)return;lastMouseMove=DateTime.UtcNow;}
                Post(new{action="compatible-video-input",session=session,type=type,value=value});
            });}catch(InvalidOperationException){}};
            ApplySurface();
            await player.Start(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"engine","mpv.exe"),source,controls,Bounded(message,"start",0,0,86400000),Bounded(message,"volume",100,0,100),Bounded(message,"speed",1,.25,4),testing,videoSurface.Handle.ToInt64(),embedTest,message.ContainsKey("smooth")&&Equals(message["smooth"],true));
        }catch(Exception error){if(compatibleSession==session)StopCompatibleVideo();Post(new{action="compatible-video-state",session=session,@event="error",message=error.Message});}
    }
    void SendDirectory(string folder,string kind,bool remember=true) {
        if(!Trusted)return;
        folder=Path.GetFullPath(folder);roots[kind]=folder;selectedFiles.Remove(kind);var handle=environment.CreateWebFileSystemDirectoryHandle(folder,CoreWebView2FileSystemHandlePermission.ReadOnly);
        string key=ComputeRootKey(folder);rootKeys[kind]=key;VerifiedDirCache(kind).Clear();
        if(remember&&!testing){roots[kind]=folder;Program.WriteAtomic(Path.Combine(Program.DataRoot,"library-roots.json"),Program.Json.Serialize(roots));}
        DirectoryScan prior;if(directoryScans.TryGetValue(kind,out prior))prior.Dispose();var scan=new DirectoryScan();directoryScans[kind]=scan;
        scan.PublishJson=json=>{if(closing||IsDisposed)return;try{BeginInvoke((Action)delegate{DirectoryScan current;if(closing||!directoryScans.TryGetValue(kind,out current)||current!=scan)return;web.CoreWebView2.PostWebMessageAsJson(json);});}catch(InvalidOperationException){}};
        web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new{action="native-folder",kind=kind,rootKey=key,rootPath=folder,scanId=scan.Id,excludedFolder=ExcludedFolder(folder)}),new List<object>{handle});
        scan.Start(folder,ExcludedFolder(folder)!=null?archiveRoot:null,kind);
    }
    void SendFiles(string[] files,string kind) {
        if(!Trusted)return;
        var handles=new List<object>();selectedFiles[kind]=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        foreach(string path in files)selectedFiles[kind][Path.GetFileName(path)]=Path.GetFullPath(path);
        foreach(string file in files)handles.Add(environment.CreateWebFileSystemFileHandle(Path.GetFullPath(file),CoreWebView2FileSystemHandlePermission.ReadOnly));
        web.CoreWebView2.PostWebMessageAsJson(Program.Json.Serialize(new{action="native-files",kind=kind,sourcePaths=files}),handles);
    }
    string ExcludedFolder(string root){if(archiveRoot==null||!MediaFileActions.Within(archiveRoot,root)||archiveRoot.Equals(root.TrimEnd('\\'),StringComparison.OrdinalIgnoreCase))return null;return new DirectoryInfo(root).Name+"/"+archiveRoot.Substring(root.TrimEnd('\\').Length+1).Replace('\\','/');}
    async Task Mutate(Dictionary<string,object> message,string kind,string action){
        string request=Convert.ToString(message["requestId"]);if(String.IsNullOrEmpty(request)||!mutations.Add(request))return;
        try{
            string relative=Convert.ToString(message["path"]),key=Convert.ToString(message["rootKey"]),source;
            bool directory=kind=="comic";
            Dictionary<string,string> picked;
            if(String.IsNullOrEmpty(key)&&!directory&&selectedFiles.TryGetValue(kind,out picked)&&picked.TryGetValue(relative,out source)){}
            else {string root;if(!roots.TryGetValue(kind,out root)||key!=RootKey(kind,root))throw new IOException("書庫已切換，請重新開啟項目後操作。");source=MediaFileActions.Resolve(root,relative);}
            if(directory?!Directory.Exists(source):!File.Exists(source))throw new IOException("原項目已不存在，或項目類型不符。");
            string destination=null;bool sourceKept=false,copied=false;
            if(action=="archive-item"){
                if(archiveRoot==null){Post(new{action="native-mutation-result",requestId=request,success=false,code="archive-root-missing",message="尚未設定封存資料夾。"});return;}
            }else if(!message.ContainsKey("confirmed")||!(message["confirmed"] is bool)||!(bool)message["confirmed"])throw new IOException("刪除尚未確認。");
            if(action!="archive-item"&&directory&&archiveRoot!=null&&MediaFileActions.Within(archiveRoot,source))throw new IOException("封存資料夾在這個項目裡面，刪除會連封存內容一起移走。請先更改封存資料夾。");
            // mpv holds the file open until its process is gone.
            StopCompatibleVideo();
            await Task.WhenAny(videoStopping,Task.Delay(2500));
            if(closing)return;
            if(action=="archive-item"){
                string group=message.ContainsKey("group")?Convert.ToString(message["group"]):null;
                string archive=archiveRoot;
                DateTime lastReport=DateTime.MinValue;
                Action<double> report=percent=>{
                    if(percent<100&&(DateTime.UtcNow-lastReport).TotalMilliseconds<500)return;
                    lastReport=DateTime.UtcNow;
                    if(!closing)try{BeginInvoke((Action)delegate{Post(new{action="native-mutation-progress",requestId=request,percent=Math.Round(percent)});});}catch(InvalidOperationException){}
                };
                // The Recycle Bin operation needs this window's thread.
                Action<string> recycle=path=>{
                    if(closing)throw new IOException("視窗正在關閉。");
                    Exception failure=null;
                    Invoke((Action)delegate{try{MediaFileActions.Recycle(path,Handle);}catch(Exception error){failure=error;}});
                    if(failure!=null)throw failure;
                };
                var cancel=closingCopy.Token;
                var work=Task.Run(()=>MediaFileActions.MoveToArchive(source,archive,group,report,cancel,recycle,testing&&(Program.ArchiveCopyTest||Program.ArchiveFailTest),testing&&Program.ArchiveFailTest));
                copying=work;
                var moved=await work;
                destination=moved.Destination;sourceKept=moved.SourceKept;copied=moved.Copied;
            }else MediaFileActions.Recycle(source,Handle);
            VerifiedDirCache(kind).Clear();
            if(!testing){
                string log=Path.Combine(Program.DataRoot,"media-actions.jsonl");
                string line=Program.Json.Serialize(new{time=DateTime.UtcNow.ToString("o"),action=action,source=source,destination=destination})+Environment.NewLine;
                Task.Run(()=>{try{File.AppendAllText(log,line,Encoding.UTF8);}catch{}}).ContinueWith(t=>{},TaskContinuationOptions.OnlyOnFaulted);
            }
            Post(new{action="native-mutation-result",requestId=request,success=true,source=source,destination=destination,copied=copied,sourceKept=sourceKept});
        }catch(Exception error){Post(new{action="native-mutation-result",requestId=request,success=false,message=error.Message});}
    }
    void SetFullscreen(bool value) {
        if(full==value)return;full=value;
        if(value) {normalBounds=Bounds;normalState=WindowState;WindowState=FormWindowState.Normal;FormBorderStyle=FormBorderStyle.None;if(!testing)Bounds=Screen.FromControl(this).Bounds;}
        else {FormBorderStyle=FormBorderStyle.Sizable;Bounds=normalBounds;WindowState=normalState;}
    }
    async Task<string> Script(string script) {return await web.CoreWebView2.ExecuteScriptAsync(script);}
    async Task Wait(string condition) {
        var watch=Stopwatch.StartNew();while(watch.ElapsedMilliseconds<15000) {if(await Script("Boolean("+condition+")")=="true")return;await Task.Delay(60);}
        throw new Exception("驗證逾時："+condition+"\n"+await Script("JSON.stringify(window.previewAPI ? {summary:previewAPI.summary(),metrics:previewAPI.metrics(),grid:document.getElementById('grid').innerHTML,mediaWorking:mediaWorking,thumbWorking:thumbWorking,thumbError:state.items[0]?.thumbError,readerError:document.getElementById('toast').textContent,firstPath:state.current?.pages?.[0]?.path,handleName:state.current?.pages?.[0]?.rootHandle?.name}:null)"));
    }
    async Task SelfTest() {
        try {
            await Wait("window.previewAPI && previewAPI.summary().items===6");
            results["startupMilliseconds"]=startup.ElapsedMilliseconds;results["runtime"]=environment.BrowserVersionString;results["browserProcessId"]=web.CoreWebView2.BrowserProcessId;
            if(Text!="慢讀隨映")throw new Exception("Application name mismatch");await Wait("document.title==='慢讀隨映'");results["applicationName"]=Text;
            results["initialSeekStep"]=Program.Json.DeserializeObject(await Script("previewAPI.summary().step"));
            results["viewport"]=Program.Json.DeserializeObject(await Script("({width:innerWidth,height:innerHeight})"));
            await Script("document.querySelector('[data-action=folder]').click()");
            await Wait("previewAPI.summary().items===2 && previewAPI.metrics().comic.done===true");
            results["nativeReadOnlyDirectoryHandle"]=true;
            await Script("window.dragImportCount=0;window.originalImportFiles=importFiles;importFiles=(...args)=>{window.dragImportCount++;return Promise.resolve()};const image=document.querySelector('#grid img');if(!image)throw new Error('No cover');const imageDrag=new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()});image.dispatchEvent(imageDrag);if(!imageDrag.defaultPrevented)throw new Error('Image drag not blocked');const transfer=new DataTransfer();transfer.items.add(new File(['test'],'internal.png',{type:'image/png'}));document.getElementById('viewerTitle').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:transfer}));document.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));if(window.dragImportCount!==0)throw new Error('Internal file drag imported');const url=new DataTransfer();url.setData('text/uri-list','https://example.invalid/image.png');document.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:url}));if(window.dragImportCount!==0)throw new Error('URL drag imported');document.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));if(window.dragImportCount!==1)throw new Error('External file drag rejected');importFiles=window.originalImportFiles");results["internalImageDragBlockedExternalFilesAccepted"]=true;
            await Script("document.querySelector('#grid [data-favorite-id]').click()");
            await Wait("document.querySelector('#grid [data-favorite-id]').getAttribute('aria-pressed')==='true'");
            string comicFavoriteKey=await Script("favoriteKey(state.items[0])");
            await Script("document.querySelector('[data-filter=favorites]').click()");
            await Wait("document.querySelectorAll('#grid .book').length===1");results["favoriteFilter"]=true;
            await Script("document.querySelector('[data-filter=all]').click()");
            await Script("manageMedia(state.items[0])");
            await Wait("document.getElementById('mediaActions').open && !document.getElementById('archiveMedia').hidden && !document.getElementById('changeArchiveRoot').hidden && document.getElementById('mediaActionCopy').textContent.includes('封存')");
            results["shareEdition"]=Program.ShareEdition;results["archiveOffered"]=true;
            await Script("document.getElementById('closeMediaActions').click()");

            await Script("document.querySelector('#grid [data-open]').click()");
            await Wait("!document.getElementById('viewer').hidden");
            await Wait("document.querySelector('#stage img') && document.querySelector('#stage img').naturalWidth>10 && document.querySelector('#stage img').style.width!==''");
            await Script("document.getElementById('readerSizeInput').value='150';document.getElementById('readerSizeInput').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true}))");
            await Wait("state.singleZoom===1.5 && document.getElementById('readerSizeUnit').textContent==='%'");
            await Script("document.getElementById('modeButton').click();document.getElementById('readerSizeInput').value='1100';document.getElementById('readerSizeInput').dispatchEvent(new Event('change'))");
            await Wait("state.width===1100 && document.getElementById('stage').style.getPropertyValue('--page-width')==='1100px'");
            await Script("document.getElementById('modeButton').click()");results["typedReaderSize"]=true;
            await Script("for(const single of [true,false]){state.single=single;state.page=0;renderPages();document.getElementById('viewer').classList.add('cinema');for(const [key,page] of [['ArrowRight',1],['ArrowRight',1],['ArrowLeft',0],['ArrowLeft',0]]){document.dispatchEvent(new KeyboardEvent('keydown',{key,code:key,bubbles:true}));if(state.page!==page||!document.getElementById('viewer').classList.contains('cinema'))throw new Error('Comic page key revealed controls: '+single+' '+key)}}state.single=true;state.page=0;renderPages();document.getElementById('viewer').dispatchEvent(new PointerEvent('pointermove',{clientY:10,bubbles:true}));if(document.getElementById('viewer').classList.contains('cinema'))throw new Error('Pointer reveal failed')");results["comicPageKeysKeepControlsHiddenBothModes"]=true;results["pointerStillRevealsControls"]=true;
            await Script("window.testZoomBefore=document.querySelector('#stage img').getBoundingClientRect().width;document.dispatchEvent(new KeyboardEvent('keydown',{key:'Process',code:'Equal',isComposing:true,bubbles:true}))");
            await Wait("document.querySelector('#stage img').getBoundingClientRect().width>window.testZoomBefore");
            await Script("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Process',code:'Minus',isComposing:true,bubbles:true}))");
            await Wait("Math.abs(document.querySelector('#stage img').getBoundingClientRect().width-window.testZoomBefore)<2");results["singleZoomPhysicalKeysUnderIME"]=true;
            await Script("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',code:'ArrowRight',bubbles:true}));");
            await Wait("previewAPI.summary().page===1");
            await Script("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',code:'ArrowDown',bubbles:true}));");
            await Wait("document.getElementById('viewerTitle').textContent==='bookB'");results["comicPagesAndFolders"]=true;
            await web.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",Program.Json.Serialize(new{type="mousePressed",x=700,y=400,button="back",buttons=8,clickCount=1}));
            await web.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",Program.Json.Serialize(new{type="mouseReleased",x=700,y=400,button="back",buttons=0,clickCount=1}));
            await Wait("document.getElementById('viewer').hidden && previewAPI.summary().items===2");results["mouseBackComicToLibrary"]=true;
            await Script("document.querySelector('[data-action=exit-viewer]').click();document.querySelector('[data-kind=video]').click();document.querySelector('[data-action=files]').click()");
            await Wait("previewAPI.summary().kind==='video' && previewAPI.summary().items===1");
            await Wait("document.querySelector('#grid img.ready') && document.querySelector('#grid img.ready').naturalWidth===360");results["actualVideoThumbnail"]=true;
            await Script("document.querySelector('#grid [data-open]').click()");
            await Wait("document.querySelector('video') && document.querySelector('video').readyState>=2");
            await Script("document.getElementById('favoriteCurrent').click()");await Wait("isFavorite(state.current)");string videoFavoriteKey=await Script("favoriteKey(state.current)");results["videoFavoriteToggle"]=true;

            await Script("document.querySelector('video').pause();document.querySelector('video').currentTime=2;document.getElementById('quickStep').value='2.5';document.getElementById('quickStep').dispatchEvent(new Event('change'))");
            await Wait("Math.abs(document.querySelector('video').currentTime-2)<.2");
            await Script("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',code:'ArrowRight',bubbles:true}))");
            await Wait("Math.abs(document.querySelector('video').currentTime-4.5)<.3");results["nativeFileHandleVideoAndCustomSeek"]=true;
            await Script("document.getElementById('videoVolume').value='25';document.getElementById('videoVolume').dispatchEvent(new Event('input'));document.querySelector('video').muted=true;document.getElementById('videoVolume').value='40';document.getElementById('videoVolume').dispatchEvent(new Event('input'))");
            await Wait("Math.abs(document.querySelector('video').volume-.4)<.01 && !document.querySelector('video').muted");results["volumeSliderAndUnmute"]=true;
            await Script("document.querySelector('video').dispatchEvent(new MouseEvent('click',{bubbles:true}))");
            await Wait("!document.querySelector('video').paused");
            await Script("document.querySelector('video').dispatchEvent(new MouseEvent('click',{bubbles:true}))");
            await Wait("document.querySelector('video').paused");results["clickVideoPlayPause"]=true;

            await Script("document.getElementById('stage').focus()");await Task.Delay(2600);results["autoHide"]=await Script("document.getElementById('viewer').classList.contains('cinema')")=="true";
            await Script("document.querySelector('video').pause();document.querySelector('video').currentTime=5;document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',code:'ArrowRight',bubbles:true}))");
            await Wait("Math.abs(document.querySelector('video').currentTime-7.5)<.3 && document.getElementById('viewer').classList.contains('cinema')");
            await Script("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',code:'ArrowLeft',bubbles:true}))");
            await Wait("Math.abs(document.querySelector('video').currentTime-5)<.3 && document.getElementById('viewer').classList.contains('cinema')");results["seekKeepsControlsHidden"]=true;
            await Script("resetSeek();document.querySelector('video').currentTime=0;window.seekCalls=[];window.plainApplySeek=applySeek;applySeek=delta=>{seekCalls.push(delta);plainApplySeek(delta)};for(let i=0;i<6;i++)document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',code:'ArrowRight',bubbles:true}));window.seekCallsAtOnce=seekCalls.length");
            await Wait("seekCallsAtOnce===1 && seekCalls.length===2 && seekCalls[0]===2.5 && seekCalls[1]===12.5 && Math.abs(document.querySelector('video').currentTime-15)<.4");
            await Script("applySeek=plainApplySeek;resetSeek()");results["heldSeekIsThrottledAndSummed"]=true;
            await Script("document.querySelector('video').currentTime=1");await Wait("Math.abs(document.getElementById('videoSeek').value-1)<.2");
            await Script("const bar=document.getElementById('videoSeek');bar.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));bar.value=12;bar.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('video').currentTime=3");
            await Task.Delay(600);
            await Wait("Math.abs(document.getElementById('videoSeek').value-12)<.2 && Math.abs(document.querySelector('video').currentTime-3)<.2");
            await Script("document.getElementById('videoSeek').dispatchEvent(new Event('change',{bubbles:true}))");
            await Wait("Math.abs(document.querySelector('video').currentTime-12)<.4");results["seekBarDragNotPulledBack"]=true;
            // The off-screen test window deliberately never takes the user's OS focus.
            await Script("document.querySelector('#videoDock button').focus();document.querySelector('#videoDock button').dispatchEvent(new FocusEvent('focusin',{bubbles:true}))");
            await Wait("!document.getElementById('viewer').classList.contains('cinema')");results["focusEventRevealsControls"]=true;
            using(var stream=File.Create(Path.Combine(Program.TestRoot,"native-preview.png"))) await web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
            await web.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",Program.Json.Serialize(new{type="mousePressed",x=700,y=400,button="back",buttons=8,clickCount=1}));
            await web.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",Program.Json.Serialize(new{type="mouseReleased",x=700,y=400,button="back",buttons=0,clickCount=1}));
            await Wait("document.getElementById('viewer').hidden && previewAPI.summary().kind==='video'");results["mouseBackVideoToLibrary"]=true;
            await Script("document.querySelector('[data-action=exit-viewer]').click();document.querySelector('[data-action=settings]').click();document.getElementById('step').value='7.5';document.getElementById('step').dispatchEvent(new Event('change'));document.getElementById('settings').close();document.getElementById('shelfSort').value='name-desc';document.getElementById('shelfSort').dispatchEvent(new Event('change'))");
            var reloaded=new TaskCompletionSource<bool>();
            EventHandler<CoreWebView2NavigationCompletedEventArgs> handler=null;
            handler=delegate(object sender,CoreWebView2NavigationCompletedEventArgs e){web.CoreWebView2.NavigationCompleted-=handler;reloaded.TrySetResult(e.IsSuccess);};
            web.CoreWebView2.NavigationCompleted+=handler;web.CoreWebView2.Reload();
            if(await Task.WhenAny(reloaded.Task,Task.Delay(15000))!=reloaded.Task || !await reloaded.Task)throw new Exception("Reload failed");
            await Wait("window.previewAPI");
            await Script("document.querySelector('[data-kind=video]').click()");
            await Wait("previewAPI.summary().step===7.5");results["settingsSurviveReload"]=true;await Wait("state.sortMode==='name-desc' && document.getElementById('shelfSort').value==='name-desc'");results["sortSurvivesReload"]=true;
            await Wait("favoriteState.comic["+comicFavoriteKey+"]===true && favoriteState.video["+videoFavoriteKey+"]===true");results["comicAndVideoFavoritesSurviveReload"]=true;

            SetFullscreen(true);if(FormBorderStyle!=FormBorderStyle.None)throw new Exception("Fullscreen border failed");SetFullscreen(false);results["nativeFullscreenRestore"]=true;
            if(File.Exists(Path.Combine(Program.TestRoot,"formats","fixture.avi")))await CompatibilitySelfTest();
            results["standaloneEmbeddedResources"]=true;results["passed"]=true;
            File.WriteAllText(Path.Combine(Program.TestRoot,"result.json"),Program.Json.Serialize(results),Encoding.UTF8);
            Close();
        }catch(Exception error){Fail(error);}
    }
    // Novel library: native scan scope, TXT/Word/EPUB parsing in WebView2, progress and read guards.
    async Task NovelSelfTest(){
        try{
            await Wait("window.previewAPI && previewAPI.novel");
            await Script("activateKind('novel')");
            SendDirectory(Path.Combine(Program.TestRoot,"novel-fixtures"),"novel");
            await Wait("previewAPI.metrics().novel.done===true && state.items.length===5 && state.items.every(i=>i.type==='novel')");
            results["nativeScanFindsOnlyNovelFormats"]=true;
            var expected=new Dictionary<string,string>{{"big5","txt"},{"gbk","txt"},{"plain-utf8","txt"},{"word","docx"},{"sample","epub"}};
            foreach(var pair in expected){
                await Script("openItem(state.items.find(i=>i.title==='"+pair.Key+"').id)");
                await Wait("document.querySelector('.novel-error') || (previewAPI.novel().open && document.querySelector('.novel-body'))");
                string failure=await Script("document.querySelector('.novel-error')?.innerText||''");if(failure!="\"\"")throw new Exception("Novel open failed ("+pair.Key+"): "+failure);
                await Wait("previewAPI.novel().format==='"+pair.Value+"' && previewAPI.novel().chapters>=5 && (document.querySelector('.novel-body').textContent.trim().length>0||document.querySelector('.novel-body img')?.naturalWidth>0)");
                results["open_"+pair.Key]=await Script("JSON.stringify(previewAPI.novel().titles.slice(0,3))");
            }
            await Script("renderNovelChapter(3,0)");await Wait("previewAPI.novel().chapter===3");
            await Script("closeViewer()");
            await Wait("document.getElementById('viewer').hidden && state.progress[state.items.find(i=>i.title==='sample').id]?.chapter===3");results["progressSavedOnClose"]=true;
            await Wait("[...document.querySelectorAll('img[data-novel]')].some(img=>img.classList.contains('ready'))");results["epubCoverExtracted"]=true;
            await Script("window.novelGuards=null;const root=libraries.novel.rootName;Promise.all([{path:root+'/big5.txt',rootKey:'bad'},{path:root+'/notes.json',rootKey:libraries.novel.rootKey},{path:root+'/../outside.txt',rootKey:libraries.novel.rootKey}].map(async request=>{try{await nativeReadFile({...request,mediaKind:'novel'});return false}catch{return true}})).then(rows=>window.novelGuards=rows)");
            await Wait("Array.isArray(window.novelGuards)");
            string guards=await Script("JSON.stringify(window.novelGuards)");results["readGuards"]=guards;
            if(guards!="\"[true,true,true]\"")throw new Exception("Novel read guard failed: "+guards);
            File.WriteAllText(Path.Combine(Program.TestRoot,"novel-result.json"),Program.Json.Serialize(results),Encoding.UTF8);Close();
        }catch(Exception error){Fail(error);}
    }
    async Task JpegSelfTest(){
        try{
            await Wait("window.previewAPI && previewAPI.metrics");
            SendDirectory(Path.Combine(Program.TestRoot,"jpeg-fixtures"),"comic");
            await Wait("previewAPI.metrics().comic.done && state.items.length===2");
            await Script("window.jpegRootHandle=state.items.find(item=>item.folder.includes('第1')).pages[0].rootHandle;window.jpegRootKey=libraries.comic.rootKey;window.jpegSnapshot=state.items.map(item=>({folder:item.folder,pages:item.pages.map(page=>({name:page.name,path:page.path,rootHandle:jpegRootHandle}))}));window.jpegSeedReady=false;(async()=>{const target=state.items.find(item=>item.folder.includes('第1'));await cachePut('indexes','comic',{rootKey:jpegRootKey,items:[{id:target.id,title:target.title,folder:target.folder,type:'comic',pages:['0001_gone.jpg','0002_long.jpg','0003.jpg']}]});window.jpegTarget=target.id;window.jpegSeedReady=true;})()");
            await Wait("window.jpegSeedReady");
            await Script("window.jpegScanGate=new Promise(resolve=>window.releaseJpegScan=resolve);async function* jpegDelayed(){await jpegScanGate;yield{directoryDone:jpegRootHandle.name+'/'};for(const item of jpegSnapshot){for(const page of item.pages)yield page;yield{directoryDone:item.folder+'/'}}}window.jpegImport=importFiles(jpegDelayed(),jpegRootHandle.name,{kind:'comic',rootHandle:jpegRootHandle,rootKey:jpegRootKey})");
            await Wait("previewAPI.metrics().comic.cacheUsed && state.items.length===1");
            await Script("state.single=false;openItem(jpegTarget)");
            await Wait("state.current && state.current.pages.length===3");
            await Script("releaseJpegScan()");
            await Wait("libraries.comic.freshFolders.has(state.current.folder) && state.current.pages.length===2 && document.querySelector('#stage img').naturalHeight===10082");
            results["cachedMissingFirstPageRecovered"]=true;results["cachedReaderDidNotDeadlockScan"]=true;results["unicodeNestedJpegRead"]=true;results["tallJpegContinuousDecoded"]=true;
            await Script("state.single=true;changePage(1)");
            await Wait("state.page===1 && document.querySelector('#stage img').naturalWidth===800 && document.querySelector('#stage img').naturalHeight===1200");
            results["jpegSinglePageDecoded"]=true;results["freshPageCount"]=2;await Script("window.jpegNativeGuards=null;Promise.all([{path:'../fixture.mp4',rootKey:jpegRootKey},{path:'0002_long.jpg',rootKey:'bad'}].map(async request=>{try{await nativeReadFile({...request,mediaKind:'comic'});return false}catch{return true}})).then(rows=>window.jpegNativeGuards=rows.every(Boolean))");await Wait("window.jpegNativeGuards===true");results["nativeReadRejectsOutsideAndStaleRoot"]=true;await Script("closeViewer()");await Wait("previewAPI.metrics().comic.done && state.items.length===2");results["scanResumedAfterReader"]=true;results["passed"]=true;
            File.WriteAllText(Path.Combine(Program.TestRoot,"jpeg-result.json"),Program.Json.Serialize(results),Encoding.UTF8);Close();
        }catch(Exception error){Fail(error);}
    }
    async Task CompatibilitySelfTest(){
        var matrix=new Dictionary<string,object>();
        foreach(string extension in new[]{"mp4","avi","mkv","ts","wmv"}){
            using(var player=new CompatibleVideo()){
                bool next=false;player.Input=(type,value)=>{if(type=="key"&&value=="ArrowDown")next=true;};
                await player.Start(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"engine","mpv.exe"),Path.Combine(Program.TestRoot,"formats","fixture."+extension),Path.Combine(Program.TestRoot,"input.conf"),0,40,1,true,0,false);
                var clock=Stopwatch.StartNew();while((!player.Loaded||!player.HasAudio||!player.HasVideo)&&clock.ElapsedMilliseconds<10000)await Task.Delay(50);
                if(!player.Loaded||!player.HasAudio||!player.HasVideo)throw new Exception(extension+" audio/video decode failed: "+player.Failure);
                player.Send("seek",5,"absolute+exact");clock.Restart();while(Math.Abs(player.Position-5)>.4&&clock.ElapsedMilliseconds<5000)await Task.Delay(50);
                if(Math.Abs(player.Position-5)>.4)throw new Exception(extension+" seek failed: position="+player.Position+" duration="+player.Duration);
                player.Send("set_property","volume",35);player.Send("set_property","pause",false);clock.Restart();while((player.Position<5.3||Math.Abs(player.Volume-35)>.1)&&clock.ElapsedMilliseconds<5000)await Task.Delay(50);
                if(player.Position<5.3||Math.Abs(player.Volume-35)>.1)throw new Exception(extension+" playback/volume failed");
                player.Send("script-message","slowread-key","ArrowDown");clock.Restart();while(!next&&clock.ElapsedMilliseconds<3000)await Task.Delay(50);if(!next)throw new Exception("Input forwarding failed");
                matrix[extension]=new{audio=player.HasAudio,video=player.HasVideo,duration=player.Duration,seek=player.Position,volume=player.Volume,next=next};
            }
        }
        results["nativeFormatMatrix"]=matrix;
        SendFiles(new[]{Path.Combine(Program.TestRoot,"formats","fixture.mkv")},"video");
        await Wait("state.items.length===1 && state.items[0].path.endsWith('.mkv')");await Script("openItem(state.items[0].id)");
        var automatic=Stopwatch.StartNew();while((compatibleVideo==null||!compatibleVideo.Loaded)&&automatic.ElapsedMilliseconds<10000)await Task.Delay(50);
        if(compatibleVideo==null||!compatibleVideo.Loaded)throw new Exception("MKV automatic route failed");
        await Script("closeViewer()");results["mkvAutomaticNativeRoute"]=true;
        await Script("document.querySelector('[data-action=files]').click()");await Wait("state.items.length===1 && state.items[0].path.endsWith('.mp4')");
        await Script("openItem(state.items[0].id);document.querySelector('video').dispatchEvent(new Event('error'))");
        var started=Stopwatch.StartNew();while((compatibleVideo==null||!compatibleVideo.Loaded)&&started.ElapsedMilliseconds<10000)await Task.Delay(50);
        if(compatibleVideo==null||!compatibleVideo.Loaded)throw new Exception("Compatible bridge failed");
        compatibleVideo.Send("seek",4,"absolute+exact");await Wait("compatibleSession && Math.abs(compatibleSession.time-4)<.5");
        compatibleVideo.Send("quit");await Wait("!document.getElementById('viewer').hidden && document.getElementById('stage').textContent.includes('相容播放核心已結束') && document.getElementById('replayCompatible') && state.progress[state.items[0].id].time>3.5");results["compatibleCoreExitKeepsViewerAndProgress"]=true;
        await Script("document.getElementById('replayCompatible').click()");await Loaded("replay");await Until(()=>Math.Abs(compatibleVideo.Position-4)<1,"replay resumes");results["compatibleReplayResumes"]=true;
        await Script("closeViewer()");await Until(()=>compatibleVideo==null&&!videoSurface.Visible,"close stops core");
        // Unselected absolute paths cannot be handed to the decoder.
        await StartCompatibleVideo(new Dictionary<string,object>{{"session","rejected"},{"rootKey","invalid"},{"path",Path.Combine(Program.TestRoot,"fixture.mp4")}});
        if(compatibleVideo!=null)throw new Exception("Unscoped native path accepted");results["compatiblePathScope"]=true;
        await TransportStreamSelfTest();
        await EmbedSelfTest();
    }
    async Task Until(Func<bool> condition,string what){
        var watch=Stopwatch.StartNew();while(watch.ElapsedMilliseconds<10000){if(condition())return;await Task.Delay(50);}
        var player=compatibleVideo;
        throw new Exception("驗證逾時："+what+(player==null?" (no player)":" position="+player.Position+" duration="+player.Duration+" paused="+player.Paused+" failure="+player.Failure));
    }
    Task Loaded(string what){return Until(()=>compatibleVideo!=null&&compatibleVideo.Loaded,what+" load");}
    async Task OpenOnly(string file){
        SendFiles(new[]{file},"video");
        await Wait("state.items.length===1 && state.items[0].path==="+Program.Json.Serialize(Path.GetFileName(file)));
        await Script("openItem(state.items[0].id)");
    }
    async Task TransportStreamSelfTest(){
        string engine=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"engine","mpv.exe"),input=Path.Combine(Program.TestRoot,"input.conf");
        foreach(string name in new[]{"offset","disc","longgop"}){
            string file=Path.Combine(Program.TestRoot,"formats",name+".ts");
            if(!File.Exists(file))continue;
            double target=name=="longgop"?46.3:5;
            using(var player=new CompatibleVideo()){
                await player.Start(engine,file,input,0,40,1,true,0,false);
                await Until(()=>player.Loaded,name+" load");
                if(player.Duration>200)throw new Exception(name+" duration is not sane: "+player.Duration);
                player.Send("seek",target,"absolute+exact");await Until(()=>Math.Abs(player.Position-target)<.4,name+" exact seek, position="+player.Position);
                results["ts_"+name]=new{duration=player.Duration,seek=player.Position};
                if(name=="disc"){
                    player.Send("seek",16,"absolute+exact");await Until(()=>Math.Abs(player.Position-16)<.4,"disc seek before join");
                    bool finished=false;player.Notify=ev=>{if(ev=="ended"||ev=="closed")finished=true;};
                    player.Send("set_property","speed",4);player.Send("set_property","pause",false);
                    await Until(()=>player.Position>26,"disc plays across the join, position="+player.Position);
                    if(finished||player.Position>34)throw new Exception("disc.ts jumped at the join: "+player.Position);
                    results["discontinuousTsPlaysAcrossJoin"]=new{position=player.Position,duration=player.Duration};
                }
            }
        }
        foreach(var pair in new Dictionary<string,double>{{"offset",5},{"disc",25}}){
            string file=Path.Combine(Program.TestRoot,"formats",pair.Key+".ts");
            if(!File.Exists(file))continue;
            await OpenOnly(file);await Loaded(pair.Key);
            double target=pair.Value;
            compatibleVideo.Send("seek",target,"absolute+exact");
            await Wait("compatibleSession && Math.abs(compatibleSession.time-"+target+")<.5");
            await Script("closeViewer()");await Script("openItem(state.items[0].id)");await Loaded(pair.Key+" reopen");
            await Task.Delay(800);
            if(Math.Abs(compatibleVideo.Position-target)>2)throw new Exception(pair.Key+".ts resume failed: "+compatibleVideo.Position);
            results["tsResume_"+pair.Key]=compatibleVideo.Position;
            await Script("closeViewer()");
        }
        // A length that is only an estimate must not be read as "already finished".
        string stream=Path.Combine(Program.TestRoot,"formats","fixture.ts");
        await OpenOnly(stream);await Loaded("near end ts");await Script("closeViewer()");
        await Script("state.progress[state.items[0].id]={time:18,duration:19};openItem(state.items[0].id)");await Loaded("near end ts reopen");
        await Until(()=>Math.Abs(compatibleVideo.Position-18)<1.5,"near-end TS position kept");results["nearEndTsKeepsPosition"]=true;
        await Script("state.autoplay=false");
        compatibleVideo.Send("set_property","pause",false);
        await Wait("document.getElementById('viewer').hidden && state.progress[state.items[0].id].ended===true");results["realEndMarksFinished"]=true;
        await Script("openItem(state.items[0].id)");await Loaded("finished reopen");await Task.Delay(500);
        if(compatibleVideo.Position>1)throw new Exception("Finished video did not restart: "+compatibleVideo.Position);
        results["finishedRestartsFromZero"]=true;await Script("closeViewer()");
    }
    delegate bool WindowVisitor(IntPtr window,IntPtr data);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visitor,IntPtr data);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint process);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string className,string title);
    static int VisibleTopWindows(int pid){
        int count=0;EnumWindows((window,data)=>{uint owner;GetWindowThreadProcessId(window,out owner);if(owner==pid&&IsWindowVisible(window))count++;return true;},IntPtr.Zero);return count;
    }
    // The real video output, drawn into the panel of the off-screen test window.
    async Task EmbedSelfTest(){
        embedTest=true;
        await OpenOnly(Path.Combine(Program.TestRoot,"formats","fixture.mkv"));
        await Script("delete state.progress[state.items[0].id];closeViewer();openItem(state.items[0].id)");
        await Loaded("embedded");
        // A previous decoder may still be closing, so look for the current one among the children.
        await Until(()=>{
            for(IntPtr child=FindWindowEx(videoSurface.Handle,IntPtr.Zero,null,null);child!=IntPtr.Zero;child=FindWindowEx(videoSurface.Handle,child,null,null)){uint owner;GetWindowThreadProcessId(child,out owner);if(owner==compatibleVideo.ProcessId)return true;}
            return false;
        },"mpv child window inside the panel");
        if(VisibleTopWindows(compatibleVideo.ProcessId)!=0)throw new Exception("mpv opened its own top-level window");
        if(!videoSurface.Visible)throw new Exception("Video panel hidden");
        var slot=(Dictionary<string,object>)Program.Json.DeserializeObject(await Script("(()=>{const r=document.getElementById('nativeVideoSlot').getBoundingClientRect();return{x:r.left*devicePixelRatio,y:r.top*devicePixelRatio,w:r.width*devicePixelRatio,h:r.height*devicePixelRatio}})()"));
        if(Math.Abs(Convert.ToDouble(slot["x"])-videoSurface.Left)>2||Math.Abs(Convert.ToDouble(slot["y"])-videoSurface.Top)>2||Math.Abs(Convert.ToDouble(slot["w"])-videoSurface.Width)>2||Math.Abs(Convert.ToDouble(slot["h"])-videoSurface.Height)>2)throw new Exception("Panel does not match the stage: "+videoSurface.Bounds);
        results["videoEmbeddedInMainWindow"]=new{panel=videoSurface.Bounds.ToString(),client=ClientSize.ToString()};
        double step=Convert.ToDouble(Program.Json.DeserializeObject(await Script("state.step")));
        double before=compatibleVideo.Position;
        compatibleVideo.Send("keypress","RIGHT");await Until(()=>Math.Abs(compatibleVideo.Position-before-step)<.6,"RIGHT seeks by the configured step "+step);
        results["embeddedArrowSeeksByStep"]=step;
        await Task.Delay(400);
        compatibleVideo.Send("keypress","SPACE");await Until(()=>!compatibleVideo.Paused,"SPACE plays");
        compatibleVideo.Send("keypress","SPACE");await Until(()=>compatibleVideo.Paused,"SPACE pauses");
        compatibleVideo.Send("keypress","MBTN_LEFT");await Until(()=>!compatibleVideo.Paused,"click plays");
        compatibleVideo.Send("keypress","MBTN_LEFT");await Until(()=>compatibleVideo.Paused,"click pauses");
        results["embeddedSpaceAndClickTogglePause"]=true;
        await Task.Delay(600);before=compatibleVideo.Position;
        compatibleVideo.Send("keypress","PGUP");compatibleVideo.Send("keypress","]");compatibleVideo.Send("keypress","q");await Task.Delay(900);
        if(compatibleVideo==null||Math.Abs(compatibleVideo.Position-before)>.3||!compatibleVideo.Paused)throw new Exception("mpv default bindings are still active");
        results["embeddedDefaultBindingsDisabled"]=true;
        await Script("manageMedia(state.current)");await Until(()=>!videoSurface.Visible,"dialog hides the panel");
        await Script("document.getElementById('closeMediaActions').click()");await Until(()=>videoSurface.Visible,"panel returns");
        results["dialogHidesVideoPanel"]=true;
        int width=videoSurface.Width;
        await Script("toggleDrawer()");await Until(()=>videoSurface.Width<width,"drawer narrows the panel");
        await Script("toggleDrawer()");await Until(()=>videoSurface.Width==width,"drawer closed");
        results["drawerDoesNotCoverVideo"]=true;
        compatibleVideo.Send("keypress","MBTN_LEFT_DBL");await Until(()=>full,"double click enters window fullscreen");
        await Wait("document.getElementById('viewer').classList.contains('host-fullscreen')");
        await Task.Delay(2800);
        await Wait("document.getElementById('viewer').classList.contains('cinema')");
        await Until(()=>videoSurface.Height>=ClientSize.Height-2,"fullscreen idle video fills the window");
        compatibleVideo.Send("keypress","MOUSE_MOVE");await Task.Delay(100);
        await Script("showChrome()");await Until(()=>videoSurface.Height<ClientSize.Height-100,"controls get their own space");
        results["fullscreenPanelFollowsControls"]=true;
        compatibleVideo.Send("keypress","ESC");await Until(()=>!full&&compatibleVideo!=null,"ESC leaves fullscreen first");
        await Wait("!document.getElementById('viewer').hidden");
        double saved=compatibleVideo.Position;int pid=compatibleVideo.ProcessId;
        compatibleVideo.Send("keypress","ESC");
        await Wait("document.getElementById('viewer').hidden && Math.abs(state.progress[state.items[0].id].time-"+saved.ToString(System.Globalization.CultureInfo.InvariantCulture)+")<1.5");
        await Until(()=>compatibleVideo==null&&!videoSurface.Visible,"ESC closes the player");
        await Until(()=>{try{using(var process=Process.GetProcessById(pid))return process.HasExited;}catch(ArgumentException){return true;}},"mpv exits");
        results["embeddedEscapeReturnsToLibrary"]=true;
        await Script("openItem(state.items[0].id)");await Loaded("embedded reopen");await Task.Delay(500);
        compatibleVideo.Send("keypress","ENTER");await Until(()=>full,"ENTER enters fullscreen");
        await Task.Delay(300);compatibleVideo.Send("keypress","F11");await Until(()=>!full,"F11 leaves fullscreen");
        results["embeddedEnterAndF11ToggleFullscreen"]=true;
        compatibleVideo.Send("keypress","MBTN_BACK");await Wait("document.getElementById('viewer').hidden");await Until(()=>compatibleVideo==null&&!videoSurface.Visible,"mouse back closes");
        results["embeddedMouseBackReturnsToLibrary"]=true;
        SendFiles(new[]{Path.Combine(Program.TestRoot,"formats","fixture.avi"),Path.Combine(Program.TestRoot,"formats","fixture.mkv")},"video");
        await Wait("state.items.length===2");
        await Script("openItem(getSortedCatalogueItems(libraries.video,state.sortMode)[0].id)");await Loaded("embedded pair");
        string first=await Script("state.current.id");
        await Task.Delay(500);compatibleVideo.Send("keypress","DOWN");await Wait("state.current.id!=="+first);await Loaded("next video");
        await Task.Delay(500);compatibleVideo.Send("keypress","UP");await Wait("state.current.id==="+first);await Loaded("previous video");
        await Until(()=>videoSurface.Visible,"panel visible after switching");
        results["embeddedUpDownSwitchesVideo"]=true;
        bool favorite=(await Script("isFavorite(state.current)"))=="true";
        await Script("document.getElementById('favoriteCurrent').click()");await Wait("isFavorite(state.current)==="+(favorite?"false":"true"));
        await Script("document.getElementById('favoriteCurrent').click()");await Wait("isFavorite(state.current)==="+(favorite?"true":"false"));
        results["embeddedFavoriteToggle"]=true;
        await Script("closeViewer()");await Until(()=>compatibleVideo==null&&!videoSurface.Visible,"viewer closed");
        embedTest=false;
    }
    // mpv holds its file open; archiving must stop it first.
    async Task ArchivePlayingVideo(string name){
        string source=Path.Combine(Program.TestRoot,name);
        File.Copy(Path.Combine(Program.TestRoot,"formats","fixture.mkv"),source);
        await Script("activateKind('video')");await OpenOnly(source);await Loaded("archive playing mkv");
        int pid=compatibleVideo.ProcessId;compatibleVideo.Send("set_property","pause",false);await Until(()=>!compatibleVideo.Paused,"mkv playing");
        await Script("document.getElementById('manageCurrent').click();document.getElementById('archiveMedia').click()");
        await Wait("!document.getElementById('mediaActions').open && state.items.length===0");
        if(File.Exists(source)||!File.Exists(Path.Combine(archiveRoot,name)))throw new Exception("Playing video was not archived");
        try{using(var process=Process.GetProcessById(pid))if(!process.HasExited)throw new Exception("mpv still running after archive");}catch(ArgumentException){}
    }
    static bool NoStaging(string folder){return !Directory.Exists(folder)||Directory.GetDirectories(folder,".慢讀隨映封存中-*",SearchOption.AllDirectories).Length==0;}
    static bool Throws(Action action){try{action();return false;}catch(IOException){return true;}catch(OperationCanceledException){return true;}}
    // --self-test-archive-copy / -fail force the cross-volume path on one disk.
    async Task ArchiveCopySelfTest(){
        try{
            string fixtures=Path.Combine(Program.TestRoot,"fixtures"),target=TestArchiveRoot,bookA=Path.Combine(fixtures,"bookA");
            await Wait("window.previewAPI && previewAPI.summary().items===6");
            await Script("window.copyProgress=[];chrome.webview.addEventListener('message',event=>{if(event.data.action==='native-mutation-progress')copyProgress.push(event.data.percent)});document.querySelector('[data-action=folder]').click()");
            await Wait("previewAPI.metrics().comic.done===true && previewAPI.summary().items===2");
            await Script("document.querySelector('#grid [data-open]').click()");await Wait("document.querySelector('#stage img')?.naturalWidth>10");
            if(Program.ArchiveFailTest){
                await Script("document.getElementById('manageCurrent').click();document.getElementById('archiveMedia').click()");
                await Wait("document.getElementById('mediaActionStatus').textContent.includes('測試')");
                if(!File.Exists(Path.Combine(bookA,"1.svg"))||!File.Exists(Path.Combine(bookA,"2.svg")))throw new Exception("Failed copy lost the source");
                if(Directory.Exists(Path.Combine(target,"bookA"))||!NoStaging(target))throw new Exception("Failed copy left files in the archive");
                await Wait("previewAPI.summary().items===2");
                results["failedCopyKeepsSourceAndCleansTarget"]=true;results["passed"]=true;
                File.WriteAllText(Path.Combine(Program.TestRoot,"archive-fail-result.json"),Program.Json.Serialize(results),Encoding.UTF8);Close();return;
            }
            if(!Throws(()=>MediaFileActions.ValidateArchiveRoot(Path.GetPathRoot(fixtures),new[]{fixtures})))throw new Exception("Drive root accepted");
            if(!Throws(()=>MediaFileActions.ValidateArchiveRoot(fixtures,new[]{fixtures})))throw new Exception("Library itself accepted");
            if(!Throws(()=>MediaFileActions.ValidateArchiveRoot(Program.TestRoot,new[]{fixtures})))throw new Exception("Library parent accepted");
            if(!Throws(()=>MediaFileActions.ValidateArchiveRoot("relative\\folder",new string[0])))throw new Exception("Relative path accepted");
            MediaFileActions.ValidateArchiveRoot(Path.Combine(fixtures,"封存"),new[]{fixtures});
            results["archiveRootValidation"]=true;
            string spare=Path.Combine(Program.TestRoot,"spare"),other=Path.Combine(Program.TestRoot,"spare-archive");
            Directory.CreateDirectory(spare);File.WriteAllText(Path.Combine(spare,"a.txt"),"keep");
            var cancelled=new System.Threading.CancellationTokenSource();cancelled.Cancel();
            if(!Throws(()=>MediaFileActions.MoveToArchive(spare,other,null,null,cancelled.Token,path=>{},true,false)))throw new Exception("Cancelled copy succeeded");
            if(!File.Exists(Path.Combine(spare,"a.txt"))||Directory.Exists(Path.Combine(other,"spare"))||!NoStaging(other))throw new Exception("Cancelled copy left files");
            results["cancelledCopyLeavesNothing"]=true;
            var kept=MediaFileActions.MoveToArchive(spare,other,null,null,System.Threading.CancellationToken.None,path=>{throw new IOException("declined");},true,false);
            if(!kept.SourceKept||!File.Exists(Path.Combine(spare,"a.txt"))||!File.Exists(Path.Combine(kept.Destination,"a.txt")))throw new Exception("Declined recycle lost data");
            results["declinedRecycleKeepsBothCopies"]=true;
            // Start from "not set" so the first archive has to ask for a folder.
            await Script("chrome.webview.postMessage({action:'clear-archive-folder'})");await Wait("archiveSettings.path===null");
            if(archiveRoot!=null)throw new Exception("Archive folder not cleared");
            await Script("document.getElementById('manageCurrent').click()");await Wait("document.getElementById('archiveMedia').textContent==='選擇資料夾並封存'");
            await Script("document.getElementById('archiveMedia').click()");
            await Wait("!document.getElementById('mediaActions').open && previewAPI.summary().items===1 && archiveSettings.path");
            if(Directory.Exists(bookA)||!File.Exists(Path.Combine(target,"bookA","1.svg"))||!File.Exists(Path.Combine(target,"bookA","2.svg"))||!NoStaging(target))throw new Exception("Folder copy archive failed");
            results["unsetArchiveAsksThenArchives"]=true;results["folderCopiedVerifiedAndSourceRecycled"]=true;
            await Wait("copyProgress.length>0 && copyProgress.includes(100)");results["copyProgressReported"]=true;
            Directory.CreateDirectory(Path.Combine(target,"bookB"));
            await Script("if(document.getElementById('viewer').hidden)document.querySelector('#grid [data-open]').click();document.getElementById('manageCurrent').click();document.getElementById('archiveMedia').click()");
            await Wait("!document.getElementById('mediaActions').open && previewAPI.summary().items===0");
            if(!File.Exists(Path.Combine(target,"bookB (2)","1.svg"))||Directory.GetFileSystemEntries(Path.Combine(target,"bookB")).Length!=0)throw new Exception("Existing folder was not preserved");
            File.WriteAllText(Path.Combine(target,"fixture.mp4"),"existing");
            await Script("closeViewer();activateKind('video');document.querySelector('[data-action=files]').click()");
            await Wait("previewAPI.summary().kind==='video' && previewAPI.summary().items===1");
            await Script("manageMedia(state.items[0]);document.getElementById('archiveMedia').click()");
            await Wait("!document.getElementById('mediaActions').open && previewAPI.summary().items===0");
            if(File.Exists(Path.Combine(Program.TestRoot,"fixture.mp4"))||!File.Exists(Path.Combine(target,"fixture (2).mp4"))||File.ReadAllText(Path.Combine(target,"fixture.mp4"))!="existing")throw new Exception("File naming or move failed");
            results["sameNameGetsNumberedNeverOverwritten"]=true;
            await ArchivePlayingVideo("playing.mkv");results["archivingPlayingMkvCopy"]=true;
            if(!NoStaging(target))throw new Exception("Staging folder left behind");
            results["passed"]=true;
            File.WriteAllText(Path.Combine(Program.TestRoot,"archive-copy-result.json"),Program.Json.Serialize(results),Encoding.UTF8);Close();
        }catch(Exception error){Fail(error);}
    }
    async Task FileActionSelfTest(){
        try{
            await Wait("window.previewAPI && previewAPI.summary().items===6");
            await Script("document.querySelector('[data-action=folder]').click()");
            await Wait("previewAPI.metrics().comic.done===true && previewAPI.summary().items===2");results["archiveDirectoryExcluded"]=true;
            await Script("document.querySelector('#grid [data-open]').click()");
            await Wait("document.querySelector('#stage img')?.naturalWidth>10");
            if(Program.ArchiveContinuationTest)await Script("toggleFavorite(state.current);state.single=false;renderPages();window.archiveHadHidden=false;new MutationObserver(()=>{if(document.getElementById('viewer').hidden)window.archiveHadHidden=true}).observe(document.getElementById('viewer'),{attributes:true,attributeFilter:['hidden']})");
            await Script("document.getElementById('manageCurrent').click();document.getElementById('archiveMedia').click()");
            await Wait("previewAPI.summary().items===1 && !document.getElementById('mediaActions').open && !document.getElementById('viewer').hidden && document.getElementById('viewerTitle').textContent==='bookB'");results["archiveAutomaticallyOpensNextBook"]=true;
            if(Directory.Exists(Path.Combine(Program.TestRoot,"fixtures","bookA"))||!File.Exists(Path.Combine(archiveRoot,"bookA","2.svg")))throw new Exception("Comic folder move failed");results["comicFolderMoved"]=true;
            if(Program.ArchiveContinuationTest){string archivedFavorite=Program.Json.Serialize(Path.Combine(archiveRoot,"bookA"));await Wait("favoriteState.comic[normalizeFavoritePath("+archivedFavorite+")]===true");results["favoriteFollowsArchive"]=true;results["readerNeverReturnedToList"]=await Script("!window.archiveHadHidden")=="true";results["continuousModePreserved"]=await Script("state.single===false")=="true";if(!(bool)results["readerNeverReturnedToList"]||!(bool)results["continuousModePreserved"])throw new Exception("Reader continuity failed");results["passed"]=true;File.WriteAllText(Path.Combine(Program.TestRoot,"archive-next-result.json"),Program.Json.Serialize(results),Encoding.UTF8);Close();return;}

            await Script("document.querySelector('#grid [data-open]').click();document.getElementById('manageCurrent').click();document.getElementById('deleteMedia').click()");
            if(!Directory.Exists(Path.Combine(Program.TestRoot,"fixtures","bookB")))throw new Exception("Deleted before confirmation");
            await Script("document.getElementById('cancelDeleteMedia').click()");
            if(!Directory.Exists(Path.Combine(Program.TestRoot,"fixtures","bookB")))throw new Exception("Cancel deleted folder");results["deleteConfirmationAndCancel"]=true;
            await Script("document.getElementById('deleteMedia').click();document.getElementById('confirmDeleteMedia').click()");
            await Wait("previewAPI.summary().items===0 && !document.getElementById('mediaActions').open");
            if(Directory.Exists(Path.Combine(Program.TestRoot,"fixtures","bookB")))throw new Exception("Recycle did not remove source");results["comicFolderRecycle"]=true;
            await Script("document.querySelector('[data-kind=video]').click();document.querySelector('[data-action=files]').click()");
            await Wait("previewAPI.summary().kind==='video' && previewAPI.summary().items===1");
            await Script("manageMedia(state.items[0]);document.getElementById('archiveMedia').click()");
            await Wait("previewAPI.summary().items===0 && !document.getElementById('mediaActions').open");
            if(File.Exists(Path.Combine(Program.TestRoot,"fixture.mp4"))||!File.Exists(Path.Combine(archiveRoot,"fixture.mp4")))throw new Exception("Selected video move failed");results["selectedVideoMoved"]=true;
            if(File.Exists(Path.Combine(Program.TestRoot,"formats","fixture.mkv"))){await ArchivePlayingVideo("playing.mkv");results["archivingPlayingMkvMove"]=true;}
            results["passed"]=true;results["browserProcessId"]=web.CoreWebView2.BrowserProcessId;
            File.WriteAllText(Path.Combine(Program.TestRoot,"file-actions-result.json"),Program.Json.Serialize(results),Encoding.UTF8);Close();
        }catch(Exception error){Fail(error);}
    }
    async Task Benchmark(){
        try{
            await Wait("window.previewAPI && previewAPI.metrics");
            string kind=Program.BenchmarkVideo?"video":"comic";
            if(Program.BenchmarkVideo)await Script("activateKind('video')");
            if(Program.BenchmarkVideo){await Script("window.benchmarkCacheReady=false;(async()=>{const old=await cacheGet('indexes','video');if(old?.items?.length)await cachePut('indexes','video',{...old,partial:true,items:old.items.slice(0,1)});window.benchmarkCacheReady=true;})()");await Wait("window.benchmarkCacheReady");}
            await Script("document.querySelector('[data-action=folder]').click()");
            await Wait("typeof previewAPI.metrics()."+kind+".firstItemsMs==='number' && previewAPI.metrics()."+kind+".rootKey && previewAPI.metrics()."+kind+".items>0");
            results["firstBatch"]=Program.Json.DeserializeObject(await Script("previewAPI.metrics()."+kind));
            var timer=Stopwatch.StartNew();while(timer.ElapsedMilliseconds<30000){if(await Script("previewAPI.metrics()."+kind+".cacheSaved===true")=="true")break;await Task.Delay(250);}
            results["final"]=Program.Json.DeserializeObject(await Script("previewAPI.metrics()."+kind));
            results["mediaContentsRead"]=false;results["browserProcessId"]=web.CoreWebView2.BrowserProcessId;
            File.WriteAllText(Path.Combine(Program.TestRoot,"benchmark.json"),Program.Json.Serialize(results),Encoding.UTF8);Close();
        }catch(Exception error){Fail(error);}
    }
}
