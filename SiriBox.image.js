// SiriBox 图片脚本：拦截 OSS 假地址，返回本机保存的生成图片（仅最近一张）
(function(){
var img=null;try{img=JSON.parse($persistentStore.read("SiriBoxImage")||"null");}catch(e){}
if(img&&img.url&&!img.b64){$done({response:{status:302,headers:{Location:img.url,"Cache-Control":"no-store"},body:""}});return;}
if(!img||!img.b64){$done({response:{status:404,headers:{"Content-Type":"text/plain"},body:"not found"}});return;}
var body=img.b64;
try{if(typeof atob==="function")body=atob(img.b64);}catch(e){}
$done({response:{status:200,headers:{"Content-Type":img.mime||"image/png","Cache-Control":"no-store"},body:body}});
})();
