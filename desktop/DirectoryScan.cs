using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

// Filename enumeration runs independently from WebView file/thumbnail requests.
internal sealed class DirectoryScan : IDisposable {
    static readonly DateTime UnixEpoch=new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc);
    static readonly HashSet<string> ImageExtensions=new HashSet<string>(StringComparer.OrdinalIgnoreCase){".jpg",".jpeg",".png",".webp",".gif",".avif",".bmp",".svg"};
    internal static readonly HashSet<string> NovelExtensions=new HashSet<string>(StringComparer.OrdinalIgnoreCase){".txt",".docx",".epub"};
    static readonly HashSet<string> VideoExtensions=new HashSet<string>(StringComparer.OrdinalIgnoreCase){".mp4",".m4v",".webm",".mov",".mkv",".avi",".wmv",".ts",".m2ts",".mts",".mpg",".mpeg",".flv",".vob",".ogv",".3gp"};

    internal readonly string Id=Guid.NewGuid().ToString("N");
    readonly CancellationTokenSource cancel=new CancellationTokenSource();
    readonly SemaphoreSlim credits=new SemaphoreSlim(3,3);
    int disposed;
    internal Action<string> PublishJson;

    internal void Acknowledge(){
        if(Volatile.Read(ref disposed)!=0)return;
        try{credits.Release();}catch(SemaphoreFullException){}catch(ObjectDisposedException){}
    }

    static void AppendJsonString(StringBuilder sb,string value){
        sb.Append('"');
        if(value!=null){
            for(int i=0;i<value.Length;i++){
                char c=value[i];
                switch(c){
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if(c<' ')sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
        }
        sb.Append('"');
    }

    internal void Start(string root,string excluded,string kind){
        var extensions=kind=="video"?VideoExtensions:kind=="novel"?NovelExtensions:ImageExtensions;
        string rootTrimmed=root.TrimEnd('\\');
        string rootName=new DirectoryInfo(root).Name;
        int rootPrefixLen=rootTrimmed.Length+1;

        Task.Run(()=>{
            var records=new StringBuilder(32768);
            int batchCount=0;
            bool firstBatch=true;
            Action<bool> flush=done=>{
                if(batchCount==0&&!done)return;
                credits.Wait(cancel.Token);
                var payload=new StringBuilder(records.Length+128);
                payload.Append("{\"action\":\"native-scan\",\"kind\":");
                AppendJsonString(payload,kind);
                payload.Append(",\"scanId\":");
                AppendJsonString(payload,Id);
                payload.Append(",\"records\":[");
                payload.Append(records);
                payload.Append("],\"done\":");
                payload.Append(done?"true":"false");
                payload.Append('}');
                records.Clear();
                batchCount=0;
                firstBatch=false;
                if(PublishJson!=null)PublishJson(payload.ToString());
            };
            Action appendComma=()=>{if(batchCount>0)records.Append(',');batchCount++;};

            var folders=new Stack<string>();
            folders.Push(root);
            try{
                while(folders.Count>0){
                    cancel.Token.ThrowIfCancellationRequested();
                    string folder=folders.Pop();
                    if(!String.IsNullOrEmpty(excluded)&&MediaFileActions.Within(folder,excluded))continue;
                    var children=new List<string>();
                    string relative=rootName+"/"+(folder.Equals(root,StringComparison.OrdinalIgnoreCase)?"":folder.Substring(rootPrefixLen).Replace('\\','/')+"/");
                    try{
                        var dirInfo=new DirectoryInfo(folder);
                        foreach(FileSystemInfo info in dirInfo.EnumerateFileSystemInfos()){
                            cancel.Token.ThrowIfCancellationRequested();
                            string name=info.Name;
                            if(name.Equals(".uav-locks",StringComparison.OrdinalIgnoreCase)||name.Equals(".git",StringComparison.OrdinalIgnoreCase)||name.Equals("$RECYCLE.BIN",StringComparison.OrdinalIgnoreCase)||name.Equals("System Volume Information",StringComparison.OrdinalIgnoreCase))continue;
                            var flags=info.Attributes;
                            if((flags&FileAttributes.Directory)!=0){
                                if((flags&FileAttributes.ReparsePoint)==0)children.Add(info.FullName);
                            }else{
                                string ext=Path.GetExtension(name);
                                if(String.IsNullOrEmpty(ext)||!extensions.Contains(ext))continue;
                                var fi=info as FileInfo;
                                long size=fi!=null?fi.Length:0;
                                long mtime=(long)(info.LastWriteTimeUtc-UnixEpoch).TotalMilliseconds;
                                appendComma();
                                records.Append("{\"name\":");
                                AppendJsonString(records,name);
                                records.Append(",\"path\":");
                                AppendJsonString(records,relative+name);
                                records.Append(",\"size\":");
                                records.Append(size);
                                records.Append(",\"mtime\":");
                                records.Append(mtime);
                                records.Append('}');
                            }
                            if(batchCount>=(firstBatch?64:512))flush(false);
                        }
                        appendComma();
                        records.Append("{\"directoryDone\":");
                        AppendJsonString(records,relative);
                        records.Append('}');
                    }catch(IOException){
                        appendComma();
                        records.Append("{\"scanError\":");
                        AppendJsonString(records,relative);
                        records.Append('}');
                    }catch(UnauthorizedAccessException){
                        appendComma();
                        records.Append("{\"scanError\":");
                        AppendJsonString(records,relative);
                        records.Append('}');
                    }
                    if(batchCount>=(firstBatch?64:512))flush(false);
                    children.Sort(StringComparer.OrdinalIgnoreCase);
                    for(int i=children.Count-1;i>=0;i--)folders.Push(children[i]);
                }
                flush(true);
            }catch(OperationCanceledException){}
            catch(Exception){
                if(!cancel.IsCancellationRequested){
                    appendComma();
                    records.Append("{\"scanError\":");
                    AppendJsonString(records,rootName+"/");
                    records.Append('}');
                    try{flush(true);}catch{}
                }
            }finally{
                if(Interlocked.CompareExchange(ref disposed,2,1)==1){
                    try{credits.Dispose();}catch{}
                    try{cancel.Dispose();}catch{}
                }
            }
        });
    }

    public void Dispose(){
        if(Interlocked.Exchange(ref disposed,1)==0){
            try{cancel.Cancel();}catch{}
            try{credits.Release();}catch{}
        }
    }
}
