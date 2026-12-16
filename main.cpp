#ifdef _WIN32
#define NOMINMAX
#include <winsock2.h>
#include <windows.h>
#include <shellapi.h>
using Sock=SOCKET;
#else
#include <sys/socket.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <signal.h>
#include <sys/stat.h>
using Sock=int;
#define closesocket close
#endif
#include <curl/curl.h>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <iostream>
#include <random>
#include <algorithm>
#include <thread>
#include <mutex>
#include <atomic>
using namespace std;
namespace fs=std::filesystem;
string origin,token;
mutex disk;
atomic<int> active{0};
constexpr size_t limit=16*1024*1024;
size_t appendData(char *p,size_t a,size_t b,void* ptr){
 auto &s=*static_cast<string*>(ptr);
 if(s.size()+a*b>limit)return 0;
 s.append(p,a*b);return a*b;
}
string relay(const string& input){
 // Method, URL and header lines followed by a blank line and the exact body.
 istringstream stream(input);
 string method,url,line,result;
 getline(stream,method);getline(stream,url);
 if(method.empty()||method.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ")!=string::npos||
 (url.find("https://")!=0&&url.find("http://")!=0)||url.find_first_of("\r\t ")!=string::npos)throw runtime_error("Invalid request");
 auto c=curl_easy_init();
 if(!c)throw runtime_error("Could not initialize curl");
 curl_slist *headers=nullptr;
 while(getline(stream,line)&&!line.empty()){
   if(line.find(':')==string::npos||line.find('\r')!=string::npos){curl_slist_free_all(headers);curl_easy_cleanup(c);throw runtime_error("Invalid header");}
   if(line.back()==':')line.back()=';';
   headers=curl_slist_append(headers,line.c_str());
 }
 string body((istreambuf_iterator<char>(stream)),{});
 curl_easy_setopt(c,CURLOPT_URL,url.c_str());
 curl_easy_setopt(c,CURLOPT_CUSTOMREQUEST,method.c_str());
 curl_easy_setopt(c,CURLOPT_HTTPHEADER,headers);
 curl_easy_setopt(c,CURLOPT_NOSIGNAL,1L);
 curl_easy_setopt(c,CURLOPT_TIMEOUT,60L);
 curl_easy_setopt(c,CURLOPT_ACCEPT_ENCODING,"");
 curl_easy_setopt(c,CURLOPT_HEADER,1L);
 curl_easy_setopt(c,CURLOPT_WRITEFUNCTION,appendData);
 curl_easy_setopt(c,CURLOPT_WRITEDATA,&result);
 if(method=="HEAD")curl_easy_setopt(c,CURLOPT_NOBODY,1L);
 else if(!body.empty()){
   curl_easy_setopt(c,CURLOPT_POSTFIELDS,body.data());
   curl_easy_setopt(c,CURLOPT_POSTFIELDSIZE,(long)body.size());
 }
 auto rc=curl_easy_perform(c);
 curl_slist_free_all(headers);curl_easy_cleanup(c);
 if(rc!=CURLE_OK)throw runtime_error(rc==CURLE_WRITE_ERROR?"Response exceeds 16 MiB":curl_easy_strerror(rc));
 return result;
}
void serve(Sock fd){
 auto reply=[&](int code,string type,const string& body){
   string data="HTTP/1.1 "+to_string(code)+(code==200?" OK":" Error")+"\r\nContent-Type: "+type+"; charset=utf-8\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\r\nContent-Length: "+to_string(body.size())+"\r\n\r\n"+body;
   for(size_t i=0;i<data.size();){int n=send(fd,data.data()+i,(int)(data.size()-i),0);if(n<=0)break;i+=n;}
 };
 try{
 string raw;
 auto more=[&](){char buf[8192];int n=recv(fd,buf,sizeof buf,0);if(n<1)throw runtime_error("Disconnected");raw.append(buf,n);};
 while(raw.find("\r\n\r\n")==string::npos){if(raw.size()>65536)return;more();}
 size_t start=raw.find("\r\n\r\n")+4;
 istringstream in(raw.substr(0,start));
 string verb,path,line,host,key,source;
 in>>verb>>path;getline(in,line);
 size_t len=0;
 while(getline(in,line)&&line!="\r"){
   auto i=line.find(':');if(i==string::npos)continue;
   string name=line.substr(0,i),val=line.substr(i+1);
   transform(name.begin(),name.end(),name.begin(),[](unsigned char c){return tolower(c);});
   val.erase(0,val.find_first_not_of(" \t"));if(!val.empty()&&val.back()=='\r')val.pop_back();
   if(name=="content-length")len=stoull(val);
   if(name=="host")host=val;
   if(name=="origin")source=val;
   if(name=="x-restman")key=val;
 }
 if("http://"+host!=origin)return reply(403,"text/plain","Invalid host");
 if(verb=="GET"){
#include "assets.h"
 return reply(404,"text/plain","Not found");
 }
 if(verb!="POST"||key!=token||source!=origin)return reply(403,"text/plain","Access denied");
 if(len>limit)throw runtime_error("Payload exceeds 16 MiB");
 while(raw.size()<start+len)more();
 string body=raw.substr(start,len);
 if(path=="/send")return reply(200,"text/plain",relay(body));
 bool local=path=="/local"||path=="/prefs"; if(!local&&path!="/load"&&path!="/save")return reply(404,"text/plain","Unknown operation");
 lock_guard<mutex> guard(disk);
 fs::path dir=".pmlite",file=dir/(local?"local.json":"collections.json");
 if(fs::is_symlink(dir)||fs::is_symlink(file))throw runtime_error("Refusing symbolic link");
 if(local){
   fs::create_directories(dir);
   auto ignore=dir/".gitignore";
   if(fs::is_symlink(ignore))throw runtime_error("Refusing linked ignore file");
   if(!fs::exists(ignore)){
     ofstream g(ignore);g<<"local.json\n*.tmp\n";g.close();
     if(!g)throw runtime_error("Cannot create gitignore");
   }else if(path=="/prefs"){
     ifstream g(ignore);string rule;bool ignored=false;
     while(getline(g,rule))if(rule=="local.json"||rule=="local.json\r"||rule=="/local.json")ignored=true;
     if(!ignored)throw runtime_error("Add local.json to .pmlite/.gitignore before saving environments");
   }
 }
 if(path=="/load"||path=="/local"){
   if(!fs::exists(file))return reply(200,"application/json","[]");
   if(!fs::is_regular_file(file)||fs::file_size(file)>limit)throw runtime_error("Invalid collection file");
   ifstream f(file,ios::binary);if(!f)throw runtime_error("Cannot read collections");
   return reply(200,"application/json",string(istreambuf_iterator<char>(f),{}));
 }
 fs::create_directories(dir);
 auto tmp=dir/("collections."+token.substr(0,12)+".tmp");
 if(fs::is_symlink(tmp)||fs::exists(tmp))throw runtime_error("Temporary file exists");
 ofstream out(tmp,ios::binary);out<<body;out.close();
 if(!out){fs::remove(tmp);throw runtime_error("Save failed");}
#ifdef _WIN32
 if(!MoveFileExW(tmp.c_str(),file.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)){fs::remove(tmp);throw runtime_error("Cannot replace collection file");}
#else
 fs::rename(tmp,file);
#endif
 reply(200,"text/plain","Saved");
 }catch(const exception& e){reply(400,"text/plain",e.what());}
}
int main(int argc,char**){
#ifdef _WIN32
 WSADATA w;WSAStartup(MAKEWORD(2,2),&w);
#else
 signal(SIGPIPE,SIG_IGN);umask(0077);
#endif
 curl_global_init(CURL_GLOBAL_DEFAULT);
 random_device rnd;
 for(int i=0;i<48;i++)token+="0123456789abcdef"[rnd()%16];
 Sock s=socket(AF_INET,SOCK_STREAM,0);
 sockaddr_in addr{};addr.sin_family=AF_INET;addr.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
 if(bind(s,(sockaddr*)&addr,sizeof addr)||listen(s,32))return 1;
#ifdef _WIN32
 int size=sizeof addr;
#else
 socklen_t size=sizeof addr;
#endif
 getsockname(s,(sockaddr*)&addr,&size);
 origin="http://127.0.0.1:"+to_string(ntohs(addr.sin_port));
 string link=origin+"/#"+token;
 cout<<link<<endl;
 if(argc==1){
#ifdef _WIN32
 ShellExecuteA(nullptr,"open",link.c_str(),nullptr,nullptr,SW_SHOWNORMAL);
#elif defined(__APPLE__)
 system(("open '"+link+"' &").c_str());
#else
 system(("xdg-open '"+link+"' >/dev/null 2>&1 &").c_str());
#endif
 }
 for(;;){
 Sock client=accept(s,nullptr,nullptr);
 if(client==Sock(-1))continue;
 if(active>=24){closesocket(client);continue;}
#ifdef _WIN32
 DWORD timeout=10000;
#else
 timeval timeout{10,0};
#endif
 for(int opt:{SO_RCVTIMEO,SO_SNDTIMEO})setsockopt(client,SOL_SOCKET,opt,(const char*)&timeout,sizeof timeout);
 ++active;
 thread([client]{serve(client);closesocket(client);--active;}).detach();
 }
}
