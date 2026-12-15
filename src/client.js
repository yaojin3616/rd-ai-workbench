window.__ModuleLoader__.load({
  id: '@dataelem/rd-ai-workbench',
  factory: require => {
    const React = require('react'), h = React.createElement
    const { useState, useEffect, useRef } = React
    const workbenchVersion = '0.5.55'
    const stages = ['待分析','设计中','待开发','开发中','待自测','待评审','待生产验证','已完成']
    const template = ['背景与目标','范围与非目标','设计结论','备选方案与取舍','接口与数据','验收标准','风险与回滚','关联资料'].map(x=>'## '+x+'\n\n待补充').join('\n\n')
    const versionsOf = t => t.versions?.length ? t.versions : [t.version || '未分配版本']
    function TaskImage({image,taskId,request,onOpen}) {
      const [url,setUrl]=useState(''),[error,setError]=useState(''),[attempt,setAttempt]=useState(0)
      useEffect(()=>{
        let active=true;setUrl('');setError('')
        if(image.status==='ready')request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'task.image',taskId,imageId:image.id})})
          .then(result=>{if(active)setUrl(result.url)}).catch(e=>{if(active)setError(e.message)})
        return()=>{active=false}
      },[taskId,image.id,image.status,attempt])
      return h('div',{className:'image-card'},url?h('button',{'aria-label':'放大查看 '+image.name,onClick:()=>onOpen({url,...image})},h('img',{src:url,alt:image.fieldName+' · '+image.name,loading:'lazy',onError:()=>{setUrl('');setError('图片无法显示')}})):
        h('div',{className:'image-placeholder',role:'status'},error||image.error||'正在加载截图…',error&&h('button',{onClick:()=>setAttempt(attempt+1)},'重新加载')),
        h('div',{className:'image-caption'},h('strong',null,image.fieldName),h('div',{className:'muted'},image.name),image.status!=='ready'&&h('div',{className:'muted'},'重新同步飞书可重试')))
    }
    function TaskImages({task,request,send,disabled}) {
      const [selected,setSelected]=useState(null),dialog=useRef(null)
      useEffect(()=>{if(selected)dialog.current?.showModal()},[selected])
      if(!task.images?.length)return null
      const count=task.images.filter(i=>i.status==='ready').length
      return h('section',{className:'task-images','aria-label':'飞书截图'},
        h('div',{className:'row between'},h('h3',null,'飞书截图 · '+count+' 张可用'),send&&h('button',{disabled:disabled||!count,onClick:send},'补充到当前 AI 会话')),
        h('p',{className:'muted'},'设计讨论、开发和测试用例生成会自动携带可用截图。已有会话可补充最新截图。'),
        task.sessions?.findLast(s=>s.phase==='设计')?.imageWarning&&h('p',{className:'muted',role:'alert'},task.sessions.findLast(s=>s.phase==='设计').imageWarning),
        h('div',{className:'image-grid'},task.images.map(image=>h(TaskImage,{key:image.id,image,taskId:task.id,request,onOpen:setSelected}))),
        h('dialog',{ref:dialog,className:'image-viewer','aria-label':selected?.name||'截图预览',onClose:()=>setSelected(null),onClick:e=>{if(e.target===dialog.current)dialog.current.close()}},selected&&h(React.Fragment,null,
          h('div',{className:'row between'},h('strong',null,selected.fieldName+' · '+selected.name),h('button',{autoFocus:true,onClick:()=>dialog.current.close()},'关闭')),
          h('img',{src:selected.url,alt:selected.fieldName+' · '+selected.name}))))
    }
    const css = `
      @scope (.pw) to (.pw-native-chat) {
      :scope{height:100%;min-height:0;min-width:0;position:relative;display:flex;flex-direction:column;font:13px -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;container-type:inline-size;overflow:hidden}
      :scope *{box-sizing:border-box}:scope button,:scope input,:scope select,:scope textarea{font:inherit;color:inherit}:scope button{cursor:pointer;border:1px solid #8794aa35;background:transparent;border-radius:8px;padding:8px 12px;text-align:left}:scope button:hover{background:#667be810}:scope button:disabled{opacity:.45;cursor:default}:scope .primary{background:#5968dc;color:#fff;border-color:#5968dc}:scope .primary:hover{background:#4a59ca}:scope a{color:#6b7de7;overflow-wrap:anywhere}:scope h1,:scope h2,:scope h3,:scope p{margin:0}:scope h1{font-size:24px;letter-spacing:-.6px;line-height:1.5}:scope h2{font-size:18px}:scope h3{font-size:14px}:scope .toolbar{height:53px;flex-shrink:0;padding:10px 22px;border-bottom:1px solid #8794aa24}:scope .row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}:scope .between{justify-content:space-between}:scope .muted{color:#8790a3;font-size:12px;line-height:1.8;overflow-wrap:anywhere}:scope .layout{display:grid;grid-template-columns:210px minmax(0,1fr);flex:1;min-height:0}:scope nav{padding:18px 10px;border-right:1px solid #8794aa24;overflow:auto;min-width:0;background:#8794aa05}:scope nav button{border:0;width:100%;margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}:scope .active{background:#6477e718!important;color:#7482ed}:scope .nav-label{font-size:10px;letter-spacing:1px;color:#8790a3;margin:24px 12px 10px}:scope .tree{padding:5px 0}:scope details.tree>summary{cursor:pointer;padding:3px 0}:scope details.tree>summary>button{display:inline-block;width:calc(100% - 18px);margin:0;vertical-align:middle;padding:7px 5px}:scope .tree details>summary{padding:7px;cursor:pointer;font-size:12px;color:#8790a3}:scope .tree .version-link{padding:7px 12px 7px 26px;font-size:12px}:scope main{overflow:auto;padding:28px 32px;min-width:0}:scope .content{max-width:1200px;margin:auto}:scope .hero{margin-bottom:24px}:scope .hero .muted{margin-top:6px}:scope .badge{font-size:11px;padding:4px 7px;border-radius:5px;background:#8794aa13;white-space:nowrap}:scope .stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:22px 0}:scope .stat{padding:15px 18px;border:1px solid #8794aa24;border-radius:10px}:scope .stat strong{display:block;font-size:25px;font-weight:600;margin-bottom:5px}:scope .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:14px;margin:18px 0}:scope .card{padding:20px;border:1px solid #8794aa2b;border-radius:12px;min-width:0}:scope .card p{margin-top:10px}:scope .project-card,:scope .version-card{width:100%;white-space:normal}:scope .project-card h2,:scope .version-card h3{overflow-wrap:anywhere;line-height:1.6}:scope .progress{height:4px;border-radius:4px;background:#8794aa20;margin:16px 0 9px;overflow:hidden}:scope .progress span{height:100%;display:block;background:#6b7ae2}:scope .tabs{display:flex;gap:22px;border-bottom:1px solid #8794aa25;margin:24px 0 20px;overflow:auto}:scope .tabs button{border:0;border-radius:0;padding:12px 0;white-space:nowrap;color:#8790a3}:scope .tabs button.active{background:none!important;border-bottom:2px solid #7482ed}:scope .group{margin:23px 0}:scope .group>summary{cursor:pointer;font-size:14px;font-weight:600;padding:12px 0;overflow-wrap:anywhere}:scope .group>summary .muted{margin-left:10px;font-weight:400}:scope .task-table{border:1px solid #8794aa25;border-radius:10px;overflow:hidden}:scope .task-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(112px,148px) 48px 175px;gap:16px;width:100%;align-items:center;border:0;border-bottom:1px solid #8794aa20;border-radius:0;padding:14px 16px}:scope .task-row:last-child{border-bottom:0}:scope .task-open{border:0;padding:0;width:100%;min-width:0}:scope .task-actions{display:flex;gap:6px;flex-wrap:wrap}:scope .task-actions button{padding:6px 9px;font-size:12px}:scope .task-title{line-height:1.65;overflow-wrap:anywhere}:scope .task-head{color:#8790a3;font-size:11px;background:#8794aa08}:scope .search{max-width:330px}:scope input,:scope select,:scope textarea{width:100%;min-width:0;border:1px solid #8794aa40;background:transparent;border-radius:8px;padding:10px}:scope select option{background:Canvas;color:CanvasText}:scope label{display:block;font-size:12px;color:#8790a3;margin:15px 0}:scope label>*{display:block;margin-top:7px}:scope textarea{min-height:430px;line-height:1.9;resize:vertical;font-family:ui-monospace,monospace}:scope .design{max-width:860px;margin:20px auto;min-height:340px;line-height:1.9;overflow-wrap:anywhere}:scope .design h2{font-size:18px;margin:28px 0 12px}:scope .design h3{margin:20px 0 8px}:scope .design p{white-space:pre-wrap;margin:9px 0}:scope pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:14px;background:#8794aa0c;border-radius:8px;font-size:12px;line-height:1.8}:scope .empty{padding:45px 20px;text-align:center;color:#8790a3;line-height:2}:scope .notice{font-size:12px;padding:8px 22px;background:#667be80b;overflow-wrap:anywhere}:scope .modal{position:absolute;inset:0;background:#16203860;z-index:10;display:flex;align-items:center;justify-content:center;padding:20px}:scope .dialog{background:var(--background,#fff);border:1px solid #8794aa40;border-radius:14px;padding:26px;width:600px;max-width:100%;max-height:100%;overflow:auto;box-shadow:0 20px 90px #0003}:scope .timeline{padding:12px 0;border-bottom:1px solid #8794aa20;line-height:1.8}:scope .path{font-family:ui-monospace,monospace;font-size:12px;overflow-wrap:anywhere}:scope .flow{padding:16px 20px;border:1px solid #8794aa25;border-radius:10px;margin:20px 0;color:#8790a3;line-height:2}:scope .flow strong{color:#7482ed}:scope .chat{height:500px;display:flex;flex-direction:column}:scope .chat>div:last-child{flex:1;min-height:0}
      :scope .detail-main{padding:0;overflow:hidden}:scope .detail-main>.content{max-width:none;height:100%}:scope .task-workspace{display:grid;grid-template-columns:minmax(0,1fr) minmax(320px,40%);height:100%;min-height:0}:scope .task-document{overflow:auto;padding:22px 28px;min-width:0}:scope .task-document .hero{margin:20px 0 10px!important}:scope .task-document h1{font-size:22px}:scope .task-document .tabs{margin:16px 0}:scope .design-panel{border:1px solid #8794aa25;border-radius:12px;overflow:clip;background:#8794aa03}:scope .panel-heading{padding:16px 18px;border-bottom:1px solid #8794aa25}:scope .panel-heading h2{font-size:14px}:scope .design-panel textarea{border:0;border-radius:0;min-height:440px;padding:20px 24px;resize:vertical;outline-offset:-3px;font-size:13px}:scope .design-panel .design{padding:0 24px;margin:16px auto}:scope .design-submit{position:sticky;bottom:0;z-index:1;padding:16px 18px;border-top:1px solid #8794aa25;background:var(--background,#f8f9fc);display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap}:scope .design-submit strong{font-size:12px}:scope .design-submit button{white-space:nowrap}:scope .requirement,:scope .archive-path{padding:12px 18px;border-bottom:1px solid #8794aa20}:scope .collaboration{display:flex;flex-direction:column;min-height:0;min-width:0;border-left:1px solid #8794aa25;background:#8794aa04}:scope .chat-body{flex:1;min-height:0;display:flex;flex-direction:column;overflow:auto}:scope .chat-body>*{flex:1;min-height:0}:scope .chat-intro{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:30px;gap:14px}:scope .ai-mark{display:grid;place-items:center;width:48px;height:48px;border-radius:15px;background:#6477e718;color:#7482ed;font-size:26px}:scope .chat-intro p{max-width:270px}:scope .run-summary{padding:14px 18px;border-bottom:1px solid #8794aa25}:scope .chat-footer{padding:10px 14px;border-top:1px solid #8794aa25;display:flex;gap:8px}:scope .task-document .flow{margin-top:0}:scope .design-guide{padding:14px 18px;border-bottom:1px solid #8794aa20;background:#6477e708}:scope .design-guide strong{font-size:12px}:scope .design-steps{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}:scope .design-step{font-size:11px;padding:4px 7px;border-radius:5px;background:#8794aa13;color:#8790a3}:scope .design-step.done{background:#23863620;color:inherit}:scope .design-help{margin-top:8px}
      :scope input[readonly]{background:#8794aa0d;color:#69768c}:scope .filter-heading{display:flex;align-items:center;gap:8px;margin:22px 0 10px}:scope .filter-rule{display:grid;grid-template-columns:minmax(0,1fr) 88px minmax(0,1fr);gap:8px}
      @container(max-width:1050px){:scope .task-workspace{grid-template-columns:minmax(0,1fr) 320px}:scope .task-document{padding:18px}:scope .task-document h1{font-size:19px}}
      @container(max-width:780px){:scope .detail-main{overflow:auto}:scope .task-workspace{display:block;height:auto}:scope .collaboration{border-left:0;border-top:1px solid #8794aa25;min-height:500px}:scope .chat-body{min-height:400px}:scope .design-panel textarea{min-height:360px}}
      :scope .task-status-stack{display:inline-flex;gap:4px;flex-direction:column;align-items:flex-start}
      :scope .task-status{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:650;line-height:1.5;padding:4px 7px;border-radius:6px;background:#8794aa18;white-space:nowrap}
      :scope .task-status::before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor}
      :scope .task-status[data-tone='active']{background:#6274e82b;color:color-mix(in srgb,#5968dc 70%,currentColor)}
      :scope .task-status[data-tone='complete']{background:#28a78226;color:color-mix(in srgb,#168365 75%,currentColor)}
      :scope .task-status[data-tone='attention']{background:#e592362e;color:color-mix(in srgb,#b36517 74%,currentColor)}
      @container(max-width:900px){:scope .layout{grid-template-columns:175px minmax(0,1fr)}:scope main{padding:20px}:scope .stats{gap:7px}:scope .stat{padding:12px}}@container(max-width:580px){:scope .layout{display:flex;flex-direction:column}:scope nav{max-height:180px;border-right:0;border-bottom:1px solid #8794aa24;flex-shrink:0}:scope nav>button{width:auto;margin-right:4px}:scope .tree{display:inline-block;vertical-align:top;max-width:100%}:scope .nav-label{margin:8px}:scope main{padding:16px;flex:1}:scope .stats{grid-template-columns:repeat(2,minmax(0,1fr))}:scope .task-row{grid-template-columns:minmax(0,1fr) 116px;gap:8px}:scope .task-row>:nth-child(3){display:none}:scope .task-actions{grid-column:1/-1}:scope .task-head{display:none}:scope h1{font-size:20px}:scope .toolbar{height:auto;padding:12px}:scope .tabs{gap:18px}}
      :scope .task-images{margin:16px 0;padding:16px;border:1px solid var(--pw-line);border-radius:12px;background:var(--pw-panel)}
      :scope .image-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;margin-top:12px}
      :scope .image-card{min-width:0;border:1px solid var(--pw-line);border-radius:9px;overflow:hidden;background:var(--pw-surface)}
      :scope .image-card button{width:100%;border:0;border-radius:0;padding:0}
      :scope .image-card img{display:block;width:100%;height:116px;object-fit:contain;background:#8794aa0a}
      :scope .image-caption{padding:8px 10px;overflow-wrap:anywhere;font-size:12px;line-height:1.6}
      :scope .image-placeholder{height:116px;display:grid;place-content:center;padding:12px;color:var(--pw-muted);font-size:12px}
      :scope .image-viewer{width:min(1100px,92vw);max-height:90vh;padding:18px;border:1px solid var(--pw-line);border-radius:12px;background:var(--pw-surface);color:var(--pw-text)}
      :scope .image-viewer::backdrop{background:#101827b3}
      :scope .image-viewer img{display:block;max-width:100%;max-height:72vh;object-fit:contain;margin:16px auto 0}
      :scope .feishu-controls{margin-top:14px}:scope .feishu-challenge{margin-top:16px;padding-top:16px;border-top:1px solid #8794aa35;display:flex;align-items:center;gap:16px;flex-wrap:wrap}:scope .feishu-challenge img{display:block;max-width:100%;height:auto}:scope .feishu-challenge button{margin-top:12px}
      :scope .delivery-section{padding:14px 0 20px;border-bottom:1px solid #8794aa35}:scope .delivery-section:first-of-type{padding-top:0}:scope .delivery-section h2{font-size:15px}:scope .delivery-skill{margin-top:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}:scope .delivery-skill code{display:inline-block;margin-left:8px;font-size:11px;color:inherit;opacity:.65}:scope .section-empty{margin-top:14px;padding:12px 14px;border-radius:6px;background:#8794aa0f;color:inherit;font-size:12px;opacity:.8}:scope .delivery-options{margin-top:16px}:scope .delivery-options>summary{cursor:pointer;padding:6px 0}:scope .pr-list{list-style:none;margin:10px 0 0;padding:0}:scope .pr-list li{padding:10px 0;border-top:1px solid #8794aa26}:scope .pr-list li a{flex:1 1 170px;overflow-wrap:anywhere}:scope .pr-state{white-space:nowrap;padding:3px 7px;border-radius:4px;background:#8794aa20;font-size:11px}:scope .pr-state[data-state=OPEN]{background:#23863627}:scope .pr-state[data-state=MERGED]{background:#8250df27}:scope .pr-state[data-state=CLOSED]{background:#cf222e27}
      :scope .case-markdown{margin-top:14px;line-height:1.65;overflow-wrap:anywhere}:scope .case-markdown h3,:scope .case-markdown p{margin:10px 0}:scope .case-table-wrap{overflow:auto;border:1px solid #8794aa35;border-radius:6px}:scope .case-table{width:100%;min-width:380px;border-collapse:collapse;text-align:left;font-size:12px}:scope .case-table th,:scope .case-table td{padding:8px 10px;vertical-align:top;border-bottom:1px solid #8794aa30}:scope .case-table th{background:#8794aa14}:scope .case-table tbody tr:last-child td{border-bottom:0}:scope textarea.case-editor,:scope textarea.pr-editor{min-height:132px;margin:10px 0;max-width:100%}
      :scope .delivery-fields{margin:12px 0 0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:7px 14px;line-height:1.6}:scope .delivery-fields dt{color:inherit;opacity:.67}:scope .delivery-fields dd{margin:0;overflow-wrap:anywhere}:scope .business-flow{list-style:none;margin:14px 0 0;padding:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap}:scope .business-flow li{display:flex;align-items:center;gap:8px;max-width:100%;font-size:12px;padding:6px 9px;background:#8794aa13;border:1px solid #8794aa39;border-radius:5px;overflow-wrap:anywhere}:scope .business-flow li:not(:first-child):before{content:'→';opacity:.6}:scope .changed-files{margin:10px 0 0;padding:0;list-style:none}:scope .changed-files li{padding:6px 0;border-top:1px solid #8794aa26;overflow-wrap:anywhere}:scope .changed-files code{font-size:11px}:scope .pr-handoff{margin-top:12px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      :scope {
        --pw-surface:var(--dsw-alias-bg-layer-1,Canvas);
        --pw-panel:var(--dsw-alias-bg-layer-2,var(--pw-surface));
        --pw-text:var(--dsw-alias-label-primary,CanvasText);
        --pw-muted:var(--dsw-alias-label-secondary,CanvasText);
        --pw-line:var(--dsw-alias-border-l2,color-mix(in srgb,var(--pw-text) 16%,transparent));
        --pw-accent:var(--dsw-alias-button-primary-fill,#5968dc);
        background:var(--pw-surface);color:var(--pw-text);letter-spacing:0;
      }
      :scope :is(.muted,.empty,.nav-label,.task-head,.tabs button,label){color:var(--pw-muted)}
      :scope h1{letter-spacing:0;overflow-wrap:anywhere}
      :scope :is(button,input,select,textarea,.toolbar,.tabs,.collaboration,.panel-heading,.design-submit){border-color:var(--pw-line)}
      :scope :is(button:hover,.active,.badge,.notice){background:var(--pw-panel);color:var(--pw-text)}
      :scope .primary{background:var(--pw-accent);color:var(--dsw-alias-label-primary-foreground,#fff);border-color:transparent}
      :scope .primary:hover{background:var(--dsw-alias-button-primary-hover,var(--pw-accent))}
      :scope .toolbar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px 16px;height:auto;min-height:53px;padding:8px 16px}
      :scope .toolbar strong{font-size:14px;font-weight:650;white-space:nowrap}
      :scope .delivery-steps{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-bottom:1px solid var(--pw-line);gap:4px;margin:18px 0 12px}
      :scope .delivery-steps button{display:flex;align-items:center;justify-content:center;gap:7px;border:0;border-bottom:2px solid transparent;border-radius:0;padding:10px 2px;font-size:13px;color:var(--pw-muted)}
      :scope .delivery-steps button[aria-pressed=true]{color:var(--pw-text);font-weight:600;border-bottom-color:var(--pw-accent)}
      :scope .delivery-steps button[aria-current="step"]::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--pw-accent);flex:none}
      :scope .task-next{padding:12px 14px;margin:0 0 16px;border-left:2px solid var(--pw-accent);background:var(--pw-accent-soft,#6477e710)}
      :scope .task-next strong{display:block;font-size:13px}
      :scope .task-next p{margin-top:3px}
      :scope .task-resources{margin-top:18px;border-top:1px solid var(--pw-line)}
      :scope .task-resources>details{border-bottom:1px solid var(--pw-line);padding:10px 0}
      :scope .task-resources>details>summary{cursor:pointer;font-size:13px;padding:4px 0}
      :scope .selftest-panel{padding:20px;border:1px solid var(--pw-line);border-radius:12px;background:var(--pw-surface)}
      :scope .selftest-panel button{padding:8px 13px;font-size:12px;border-radius:7px}
      :scope .selftest-panel .selftest-secondary{border-color:transparent;color:var(--pw-muted)}
      :scope .selftest-panel .primary{font-weight:600;padding-inline:20px}
      :scope .selftest-panel .delivery-fields{gap:12px 20px;margin:24px 0}
      :scope .selftest-tools{padding-top:16px;margin-top:20px;border-top:1px solid var(--pw-line)}
      :scope .selftest-tools button{border-color:transparent;color:var(--pw-muted)}
      :scope .toolbar-actions,:scope .toolbar-filters,:scope .toolbar-commands,:scope .toolbar-refresh{display:flex;align-items:center;gap:6px}
      :scope .toolbar-actions{flex-wrap:wrap;min-width:0;gap:6px 12px}
      :scope .toolbar-filters{gap:0;padding:2px;border:1px solid var(--pw-line);border-radius:8px;background:var(--pw-panel)}
      :scope .toolbar :is(button,select){height:32px;padding:0 8px;font-size:12px;white-space:nowrap}
      :scope .toolbar-filters :is(select,button){height:28px;border:0;border-radius:5px}
      :scope .toolbar-filters select{width:auto}
      :scope .toolbar-filters button{display:flex;align-items:center;gap:5px}
      :scope .toolbar-filters button[aria-pressed=true]{background:color-mix(in srgb,var(--pw-accent) 14%,var(--pw-surface));color:var(--pw-text)}
      :scope .toolbar button:focus-visible,:scope .toolbar select:focus-visible{outline:2px solid var(--pw-accent);outline-offset:2px}
      :scope .toolbar-check{display:grid;place-items:center;width:12px;height:12px;border:1px solid currentColor;border-radius:3px;font-size:10px;line-height:1}
      :scope .toolbar-refresh button{display:grid;place-items:center;width:32px;padding:0}
      :scope .toolbar-refresh button[aria-busy=true]{cursor:progress}
      :scope .toolbar-refresh-status{width:4.75em;font-size:11px;color:var(--pw-muted);white-space:nowrap}
      :scope .toolbar-refresh-status[data-phase=error]{color:var(--dsw-alias-label-danger,var(--pw-text))}
      @container(max-width:580px){
        :scope .toolbar{padding-inline:12px}
        :scope .toolbar-actions{gap:6px 8px}
        :scope .toolbar-refresh-status{width:4em}
      }
      @media(prefers-reduced-motion:no-preference){
        :scope .toolbar-refresh button[aria-busy=true] svg{animation:pw-refresh-spin 900ms linear infinite}
      }
      @keyframes pw-refresh-spin{to{transform:rotate(360deg)}}
      :scope :is(.dialog,.design-submit,.collaboration){background:var(--pw-surface)}
      :scope select option{background:var(--pw-surface);color:var(--pw-text)}
      :scope .tabs button.active{color:var(--pw-text);border-bottom-color:var(--pw-accent)}
      :scope .task-workspace:not(.with-chat){grid-template-columns:minmax(0,1fr)}
      :scope .design-panel{border:0;border-radius:0;background:transparent;overflow:visible}
      :scope .design-panel .panel-heading,:scope .design-submit,:scope .requirement,:scope .archive-path{padding-inline:0}
      :scope .design-panel .design{padding:0;min-height:0}
      :scope .design-panel .design h2{margin:20px 0 6px}
      :scope .design-panel .design h3{margin:16px 0 6px}
      :scope .design-panel .design p{margin:4px 0}
      :scope .design-panel .empty{text-align:left;padding:18px 0}
      :scope .design-panel textarea{padding-inline:0;min-height:360px}
      :scope .design-submit{justify-content:flex-end}
      :scope .native-chat-frame{flex:1;min-height:0;display:flex;flex-direction:column}
      :scope .collaboration .panel-heading{padding:8px 12px}
      :scope .collaboration .panel-heading h2{margin:0;overflow-wrap:anywhere}
      @container(max-width:780px){:scope .native-chat-frame{min-height:440px}}
      }
      .pw .pw-native-chat{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0}
      .pw .pw-native-chat[data-transcript-only] :is(
        header:has([data-conversation-header-leading], [data-conversation-tabs]),
        [data-slot="conversation.header"],
        [data-composer-seat],
        [data-conversation-region="composer"],
        [data-width-handle]
      ){display:none!important}
    `
    const attentionPhases = ['waiting','attention','uncertain','stopped','detached','unavailable']
    const selftestConfirmed = task => !!task.prHandoff?.allReadyAt || ['local','verified'].includes(task.prHandoff?.state) ||
      task.prHandoff?.message==='请在项目设置选择「自测完成」对应的飞书状态'
    const needsAttention = task => !!task.intervention || !!task.checkpoint || (task.stage!=='已完成' && !selftestConfirmed(task) && (attentionPhases.includes(task.run?.watch?.phase)||attentionPhases.includes(task.designWatch?.phase)))
    const developmentComplete = task => ['待自测','待评审','待生产验证'].includes(task.stage)
    const taskSteps = ['设计','开发','自测','评审']
    function currentTaskStep(task) {
      if (['待评审','待生产验证','已完成'].includes(task.stage) || selftestConfirmed(task)) return 3
      if (task.selftestRequest || developmentComplete(task)) return 2
      if (['submitted','dispatching'].includes(task.run?.state) || task.stage==='开发中') return 1
      return task.stage==='待开发' && !task.design ? 1 : 0
    }
    const resumable = task => !!task.run?.sessionId && !task.checkpoint && !task.versionConflict &&
      ['attention','stopped'].includes(task.run?.watch?.phase)
    function TaskStatus({task}) {
      const completed = task.stage === '已完成'
      const ready = !completed && developmentComplete(task)
      const label = task.stage==='待自测'?'开发完成 · 待自测':task.stage==='待评审'?'自测完成 · 待评审':task.stage==='待分析'?'待开始':task.stage
      const tone = completed || ready ? 'complete' : task.stage === '开发中' ? 'active' : 'neutral'
      return h('span',{className:'task-status-stack'},
        h('span',{className:'task-status','data-tone':tone},label),
        needsAttention(task) && h('span',{className:'task-status','data-tone':'attention'},'需人工介入'))
    }
    function FeishuTaskStatus({task}) {
      if(!task.source)return null
      const sync=task.statusSync
      const failedHandoff=task.prHandoff?.state==='needs_review'&&task.stage==='待评审'
      const label=sync?.state==='conflict'?'同步冲突':sync?.state==='pending'?'待同步':
        sync?.state==='failed'||failedHandoff?'同步失败':''
      return h('span',{className:'muted'},'飞书：'+(task.source.status||'无状态')+(label?' · '+label:''))
    }
    const runPhases = {
      queued:'等待执行', running:'AI 开发中', waiting:'等待人工处理', retrying:'等待自动重试',
      finished:'本轮已结束', attention:'需要关注', uncertain:'需核对运行', stopped:'已停止',
      detached:'原会话待打开', unavailable:'宿主不支持运行跟踪',
    }
    function ConversationPane({conversation, title, close, waiting, showComposer,adoptDocument,adopting,disabled}) {
      const [full,setFull]=useState(false)
      useEffect(()=>setFull(!!showComposer),[showComposer])
      return h('aside',{className:'collaboration','aria-label':'AI 协作'},
        h('div',{className:'row between panel-heading'},
          h('h2',null,title),
          h('div',{className:'row'},
            adoptDocument&&h('button',{type:'button',className:'primary',disabled:disabled||adopting,onClick:adoptDocument},adopting?'整理文档中…':'采纳文档'),
            conversation&&!waiting&&h('button',{type:'button',onClick:()=>setFull(value=>!value)},full?'仅看聊天':'完整会话'),
            h('button',{type:'button',onClick:close,'aria-label':'收起 AI 对话'},'收起'))),
        conversation
          ? h('div',{className:'native-chat-frame'},
            h('div',{className:'pw-native-chat','data-transcript-only':full||waiting?undefined:''},conversation))
          : h('p',{className:'empty'},'请在 DSH Desktop 中打开原生会话。'))
    }
    function Markdown({text}) {
      // Text-only rendering keeps imported content safe; raw HTML is never executed.
      return h('article',{className:'design'},text.split('\n').map((line,i)=>{
        const m = /^(#{1,3})\s+(.+)$/.exec(line)
        return m ? h(m[1].length===3?'h3':'h2',{key:i},m[2]) : line.trim() ? h('p',{key:i},line) : null
      }))
    }
    function TestCaseMarkdown({text}) {
      const lines = text.split(/\r?\n/)
      const blocks = []
      const cells = line => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'))
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes('|') && lines[i+1]?.includes('|')) {
          const headers = cells(lines[i])
          const separator = cells(lines[i+1])
          if (headers.length === separator.length && separator.every(cell => /^:?-{3,}:?$/.test(cell))) {
            const tableStart = i
            const rows = []
            i += 2
            while (i < lines.length && lines[i].trim().includes('|')) rows.push(cells(lines[i++]))
            blocks.push(h('div',{className:'case-table-wrap',key:tableStart},h('table',{className:'case-table'},
              h('thead',null,h('tr',null,headers.map((cell,j)=>h('th',{key:j,scope:'col'},cell)))),
              h('tbody',null,rows.map((row,k)=>h('tr',{key:k},headers.map((_,j)=>h('td',{key:j},row[j]||''))))))))
            i--
            continue
          }
        }
        const title = /^#{1,4}\s+(.+)$/.exec(lines[i])
        if (lines[i].trim()) blocks.push(h(title?'h3':'p',{key:i},title?.[1]||lines[i]))
      }
      return h('article',{className:'case-markdown'},blocks)
    }

    function TestCases({task, save, readOnly, busy}) {
      const [editing,setEditing] = useState(false)
      const [draft,setDraft] = useState(task.testCases || '')
      return h('section',{className:'delivery-section'},
        h('div',{className:'row between'},h('h2',null,'测试用例'),
          !readOnly && !editing && h('button',{type:'button',disabled:busy,onClick:()=>setEditing(true)},task.testCases?'编辑 Markdown':'录入 Markdown')),
        task.caseGeneration?.state==='dispatching'&&h('p',{className:'section-empty',role:'status'},'正在提交项目 case-gen skill…'),
        task.caseGeneration?.state==='running'&&h('p',{className:'section-empty',role:'status'},'case-gen 正在生成，完成后会出现在「需我处理」并通知你 review。'),
        task.caseGeneration?.state==='failed'&&h('p',{className:'section-empty',role:'alert'},'case-gen 生成失败：'+task.caseGeneration.error),
        task.caseGeneration?.state==='completed'&&h('p',{className:'section-empty',role:'status'},'已生成测试用例，等待人工 review。'),
        editing ? h('form',{onSubmit:async e=>{e.preventDefault();if(await save(draft))setEditing(false)}},
          h('textarea',{className:'case-editor','aria-label':'测试用例 Markdown',value:draft,onChange:e=>setDraft(e.target.value),placeholder:'| 编号 | 场景 | 前置条件 | 步骤 | 预期结果 |\n| --- | --- | --- | --- | --- |'}),
          h('div',{className:'row'},h('button',{type:'submit',className:'primary',disabled:busy||!draft.trim()},'保存用例'),
            h('button',{type:'button',onClick:()=>{setEditing(false);setDraft(task.testCases||'')}},'取消'))) :
          task.testCases ? h(TestCaseMarkdown,{text:task.testCases}) : h('p',{className:'section-empty'},'暂无测试用例'))
    }

    function SelftestSettings({identity,project,save,readOnly,initialEdit=false,mode='all',script,onClose}) {
      const [edit,setEdit]=useState(initialEdit),[saving,setSaving]=useState(false)
      const value={...project.selftest,...project.selftest?.server}
      const fields=[['backendUrl','已有后端地址（可选）',''],['host','服务器 IP','192.168.106.118'],['login','SSH 用户名（需要部署时填写）',''],['password','SSH 密码（留空沿用钥匙串或密钥）',''],['compose','Compose 文件','compose.selftest.yml'],['appServices','当前仓库的应用服务名','backend frontend'],['health','健康检查路径','/health'],['frontend','本机前端 npm script（可选）',''],['envName','后端地址环境变量（本机前端）','']]
      return h('section',{className:'delivery-section'},h('div',{className:'row between'},
        h('h2',null,'自测部署配置'),
        !edit&&h('button',{onClick:()=>setEdit(true)},readOnly?'查看配置项':'配置')),
        mode!=='local'&&h('p',{className:'muted'},'部署目录 /opt/selftest/'+(project.github?.replace(/\/$/,'').split('/').pop()?.replace(/\.git$/i,'')||'{GitHub 仓库名}')+'/'+(identity?.deploymentUser||'{飞书用户名}')),
        h('p',{className:'muted'},mode==='local'?'本机启动可沿用项目默认后端；仅需覆盖后端地址时填写以下配置。':'公共服务与数据复用同项目 base，网络和连接参数由 base 提供。'),
        edit?h('form',{onSubmit:async e=>{
          e.preventDefault()
          const values={...project.selftest,...project.selftest?.server,...Object.fromEntries(new FormData(e.currentTarget))}
          if(mode==='local'&&values.envName&&!values.frontend)values.frontend=script
          setSaving(true)
          try{if(await save({...values,auto:mode==='local'?!!project.selftest?.auto:values.auto==='on',type:'selftest.project',projectId:project.id})){setEdit(false);onClose?.()}}
          finally{setSaving(false)}
        }},fields.filter(([key])=>mode==='local'?['backendUrl','frontend','envName'].includes(key):mode==='server'?!['frontend','envName'].includes(key):true).map(([key,label,fallback])=>h('label',{key},label,h('input',{name:key,defaultValue:value[key]||(key==='frontend'&&mode!=='local'?script:'')||fallback,
          disabled:readOnly,type:key==='password'?'password':'text',autoComplete:key==='password'?'new-password':'off'}))),
        mode!=='local'&&h('label',null,h('input',{style:{width:'auto'},type:'checkbox',name:'auto',disabled:readOnly,defaultChecked:value.auto}),'允许 AI 在验证后部署已提交代码'),
        h('div',{className:'row'},h('button',{type:'submit',disabled:saving||readOnly},'保存配置'),h('button',{type:'button',onClick:()=>{setEdit(false);onClose?.()}},'取消')))
        :h('p',{className:'muted'},value.login?value.login+'@'+value.host+' · '+value.compose:'尚未配置'))
    }

    function SelftestPanel({task,project,identity,request,readOnly,saveSettings,deployAI,openExecution,retryAI}) {
      const [mode,setMode]=useState(''),[script,setScript]=useState(''),[local,setLocal]=useState(null)
      const [result,setResult]=useState(task.selftestResult||null),[error,setError]=useState(''),[pending,setPending]=useState(''),[logs,setLogs]=useState(null)
      const active=useRef(false),advanced=useRef(null)
      const [showSettings,setShowSettings]=useState(false)
      const openSettings=()=>{if(advanced.current)advanced.current.open=true;setShowSettings(true);advanced.current?.scrollIntoView({block:'nearest',behavior:'smooth'})}
      const configured=project?.selftest?.server?.host&&project.selftest.server.login&&identity?.deploymentUser
      const deploying=['requested','dispatching','deploying'].includes(task.selftestRequest?.state)
      const running=['running','stopping'].includes(local?.state)
      const labels={local:'本机启动',server:'服务器部署',full:'部署后端并启动本机前端'}
      useEffect(()=>{if(task.selftestResult)setResult(task.selftestResult)},[task.selftestResult])
      useEffect(()=>{
        let alive=true
        request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'selftest.run',taskId:task.id,operation:'plan'})})
          .then(plan=>{if(alive){setLocal(plan.local);setMode(plan.mode);setScript(plan.script)}})
          .catch(e=>{if(alive)setError(e.message)})
        return()=>{alive=false}
      },[task.id])
      useEffect(()=>{
        if(readOnly||mode==='server'||(!running&&!deploying&&!(task.selftestRequest?.frontendScript&&task.selftestRequest.state==='ready')))return
        let alive=true,inFlight=false
        const timer=setInterval(async()=>{
          if(inFlight)return
          inFlight=true
          try{
            const data=await request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'selftest.run',taskId:task.id,operation:'local.status'})})
            if(alive)setLocal(data)
          }catch(e){if(alive)setError(e.message)}finally{inFlight=false}
        },2000)
        return()=>{alive=false;clearInterval(timer)}
      },[running,deploying,task.selftestRequest?.state,task.id,readOnly,mode])
      const run=async operation=>{
        if(active.current)return
        active.current=true;setPending(operation);setError('')
        try{
          if(['start','restart'].includes(operation)&&mode!=='local'){
            await deployAI(mode,operation==='restart')
            return
          }
          if(operation==='refresh'){
            const plan=await request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'selftest.run',taskId:task.id,operation:'plan'})})
            setLocal(plan.local)
            if(!configured)return
          }
          const op=operation==='start'?'local.start':operation==='restart'?'local.restart':operation==='stop'?'local.stop':operation==='refresh'?'status':operation
          const data=await request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'selftest.run',taskId:task.id,operation:op,script,expected:result?.current?.directory})})
          if(op.startsWith('local.'))setLocal(data)
          else if(op==='logs')setLogs(data.logs)
          else setResult(data)
        }catch(e){setError(e.message)}finally{active.current=false;setPending('')}
      }
      const localLabels={idle:'待启动',starting:'正在启动',preparing:'准备依赖与构建',ready:local?.kind==='desktop'&&local?.readiness==='window-log'?'桌面窗口已加载':'本机服务已就绪',unhealthy:'本机服务暂未响应',failed:'启动失败',stopping:'正在停止',stopped:'已停止',interrupted:'上次启动已中断'}
      const stepStatus=!mode?'识别运行方式…':mode==='local'?(localLabels[local?.phase]||'待启动'):task.selftestRequest?.state==='deploying'?'部署后端中':deploying?'AI 准备中':running?'本机进程运行中':mode==='local'?(local?.state==='failed'?'启动失败':'待启动'):result?.healthStatus||'待部署'
      const missing=!mode?'':mode==='local'?(!script?'npm 启动脚本':''):!configured?'测试服务器配置':mode==='full'&&(!project.selftest?.frontend||!project.selftest?.envName)?'本机前端脚本和后端变量':''
      const redeploy=mode==='local'?running||!!local?.startedAt:!!(result?.current||result?.url||task.selftestRequest?.state==='ready')
      const disabled=readOnly||!!pending||deploying||!mode||!!missing||
        (mode==='local'?local?.state==='stopping'||(running&&['starting','preparing'].includes(local.phase)):!task.run?.sessionId)
      const button=(label,op,disabled=false)=>h('button',{disabled:readOnly||!!pending||disabled,onClick:()=>run(op)},label)
      return h('section',{className:'delivery-section selftest-panel'},
        h('div',{className:'row between'},h('div',null,h('h2',null,'自测环境'),h('p',{className:'muted'},stepStatus)),
          h('button',{className:'primary',disabled,onClick:()=>run(redeploy?'restart':'start')},
            pending==='restart'?'重新部署中…':pending==='start'||deploying?'启动中…':redeploy?'重新部署':'一键自测')),
        mode!=='server'&&local?.script&&h('div',{className:'card',style:{marginTop:12},'aria-live':'polite'},h('div',{className:'row between'},h('strong',null,(localLabels[local.phase]||'启动中')+' · npm run '+local.script),h('span',{className:'muted'},'已用时 '+(local.elapsedSeconds||0)+' 秒')),h('p',{className:'muted'},'当前步骤：'+(local.step||local.script)+(local.proxy?' · 已继承代理':'')),running&&local.phase!=='ready'&&h('p',{className:'muted'},'服务尚未就绪，正在等待准备或启动完成。'+(local.lastOutputAt?' 最近输出 '+Math.max(0,Math.floor(Date.now()/1000-local.lastOutputAt/1000))+' 秒前。':'')),local.healthError&&h('p',{className:'muted'},local.healthError),local.error&&h('p',{role:'alert'},local.error),h('pre',{style:{maxHeight:150,overflow:'auto',marginTop:8}},local.logs?.split('\n').filter(Boolean).slice(-6).join('\n')||'正在等待脚本输出…')),
        h('p',{className:'muted',style:{marginTop:16}},mode==='full'?'部署后端 → 检查服务 → 启动本机前端':mode==='local'?'连接项目后端 → 本机运行 → 查看日志和访问地址':'AI 准备应用 → 部署服务器 → 检查服务'),
        h('dl',{className:'delivery-fields'},
          h('dt',null,'运行方式'),h('dd',null,labels[mode]||'识别中…'),
          h(React.Fragment,null,h('dt',null,'本机目录'),h('dd',{className:'path'},local?.cwd||task.environment?.path||project.repo),
            h('dt',null,'本机状态'),h('dd',null,(localLabels[local?.phase]||'未读取')),
            h('dt',null,'本机地址'),h('dd',null,local?.url&&local.phase==='ready'&&running?h('a',{href:local.url,target:'_blank',rel:'noreferrer'},local.url):(running&&local?.url?local.url+' · 等待响应':local?.kind==='desktop'&&local?.phase==='ready'?'桌面窗口已打开':'启动后显示'))),
          ['server','full'].includes(mode)&&h(React.Fragment,null,h('dt',null,'测试服务器'),h('dd',null,project.selftest?.server?.host||'待配置'),
            h('dt',null,'后端地址'),h('dd',null,(result?.url||project.selftest?.backendUrl)?h('a',{href:result?.url||project.selftest.backendUrl,target:'_blank',rel:'noreferrer'},result?.url||project.selftest.backendUrl):'请配置已有后端，或部署后端服务'),
            h('dt',null,'后端状态'),h('dd',null,result?.healthStatus||'未读取'),h('dt',null,'当前发布'),h('dd',null,result?.current?result.current.title+' · '+result.current.sha.slice(0,12):'未读取'))),
        h('details',{className:'delivery-options',ref:advanced},h('summary',null,'自测配置'),
          h('label',null,'运行方式',h('select',{'aria-label':'自测运行方式',value:mode,disabled:!!pending||deploying||running||showSettings,onChange:e=>setMode(e.target.value)},
            h('option',{value:'local'},labels.local),h('option',{value:'server'},labels.server),h('option',{value:'full'},labels.full))),
          mode==='local'&&h('label',null,'启动脚本',h('select',{'aria-label':'npm 启动脚本',value:script,disabled:running||!!pending,onChange:e=>setScript(e.target.value)},
            !local?.scripts?.length&&h('option',{value:''},'未找到启动脚本'),local?.scripts?.map(s=>h('option',{key:s.name,value:s.name},s.name+' — '+s.command)))),
          mode==='full'&&h('p',{className:'muted'},'前端脚本 · '+(project.selftest?.frontend||'请在环境设置中配置')+'；后端变量 · '+(project.selftest?.envName||'待配置')),
          h('p',{className:'muted'},mode==='local'?'本机启动不要求配置测试服务器；默认沿用项目后端配置。':'仅部署当前项目应用，公共服务复用 base。'),!showSettings&&h('button',{type:'button',disabled:!mode,onClick:openSettings},'编辑项目自测配置'),showSettings&&h(SelftestSettings,{key:project.id+'-'+mode,project,identity,save:saveSettings,readOnly,initialEdit:true,mode,script,onClose:()=>setShowSettings(false)})),
        !readOnly&&missing&&h('div',{role:'status',className:'row'},h('span',null,'当前运行方式缺少：'+missing),h('button',{type:'button',onClick:missing==='npm 启动脚本'?()=>{if(advanced.current)advanced.current.open=true}:openSettings},'在当前任务补齐配置')),local?.error&&local?.state==='stopped'&&h('p',{role:'alert'},local.error),
        task.selftestMessage&&mode!=='local'&&h('p',{role:'status'},task.selftestMessage),
        (error||mode!=='local'&&(result?.error||result?.baseError))&&h('p',{role:'alert'},error||result.error||result.baseError),
        readOnly&&h('p',{className:'muted'},'只读预览，在 DSH 中点击一键自测即可启动。'),
        h('div',{className:'row selftest-tools'},button('刷新状态','refresh'),button('停止本机进程','stop',!running),
          button('服务器日志','logs',!configured),button('回滚后端','rollback',!result?.previous||result.current?.task!==task.id),
          h('button',{disabled:readOnly||!task.run?.sessionId,onClick:openExecution},'查看 AI 过程'),
          ['requested','dispatching'].includes(task.selftestRequest?.state)&&h('button',{disabled:readOnly,onClick:retryAI},'准备中断后重试')),
        result?.base?.services?.length>0&&h('details',null,h('summary',null,'共享服务状态'),h('p',{className:'muted'},result.base.services.map(s=>s.service+' · '+s.state).join('，'))),
        h('details',{open:!!(local?.logs||logs)},h('summary',null,'运行日志'),h('pre',{style:{maxHeight:320,overflow:'auto'}},[local?.logs,logs].filter(Boolean).join('\n')||'运行后显示日志')))
    }

    function DeliveryNotes({notes={}, save, readOnly, busy}) {
      const [editing,setEditing] = useState(false)
      const fields = [
        ['backendDeployment','后端部署记录'],
        ['backendUrl','测试后端地址','url'],
        ['envName','前端环境变量名'],
        ['frontendStart','本机启动命令'],
        ['frontendUrl','本机前端地址','url'],
      ]
      return h(React.Fragment,null,
        h('section',{className:'delivery-section'},
          h('div',{className:'row between'},h('h2',null,'部署与本机自测'),
            !readOnly&&!editing&&h('button',{type:'button',onClick:()=>setEditing(true)},'编辑记录')),
          editing ? h('form',{onSubmit:async event=>{
            event.preventDefault()
            if(await save(Object.fromEntries(new FormData(event.currentTarget))))setEditing(false)
          }},
          fields.map(([key,label,type])=>h('label',{key},label,h('input',{name:key,type:type||'text',defaultValue:notes[key]||''}))),
          h('label',null,'业务实现',h('textarea',{className:'case-editor',name:'implementation',defaultValue:notes.implementation||''})),
          h('label',null,'流程节点（每行一步，可选）',h('textarea',{className:'pr-editor',name:'flow',defaultValue:(notes.flow||[]).join('\n')})),
          h('div',{className:'row'},h('button',{type:'submit',className:'primary',disabled:busy},'保存记录'),h('button',{type:'button',onClick:()=>setEditing(false)},'取消')))
            : fields.some(([key])=>notes[key])
              ? h('dl',{className:'delivery-fields'},...fields.filter(([key])=>notes[key]).flatMap(([key,label,type])=>[
                h('dt',{key:key+'-label'},label),
                h('dd',{key},type==='url'&&/^https?:\/\//.test(notes[key])?h('a',{href:notes[key],target:'_blank',rel:'noreferrer'},notes[key]):notes[key]),
              ]))
              : h('p',{className:'section-empty'},'暂无部署或本机自测记录')),
        !editing&&h('section',{className:'delivery-section'},h('h2',null,'业务实现'),
          notes.flow?.length>0&&h('ol',{className:'business-flow','aria-label':'业务流程图'},notes.flow.map((step,index)=>h('li',{key:index},step))),
          notes.implementation?h(TestCaseMarkdown,{text:notes.implementation}):!notes.flow?.length&&h('p',{className:'section-empty'},'暂无业务实现记录')))
    }

    function Delivery({task, project, request, save, act, readOnly, busy, openExecution, configureModel, restart, startControl, selftest, startError, step, openReview}) {
      const [result,setResult] = useState(null)
      const [loading,setLoading] = useState(false)
      const [error,setError] = useState('')
      const [draft,setDraft] = useState(null)
      const [syncing,setSyncing] = useState(false)
      const [handoffError,setHandoffError] = useState('')
      const [targetStatus,setTargetStatus] = useState('')
      const reload = React.useCallback(async signal => {
        setLoading(true)
        setError('')
        try {
          const delivery = await request('action',{
            method:'POST', headers:{'content-type':'application/json'}, signal,
            body:JSON.stringify({type:'task.delivery',taskId:task.id}),
          })
          if (!signal?.aborted) setResult(delivery)
        } catch(e) {
          if (!signal?.aborted) setError(e.message)
        } finally {
          if (!signal?.aborted) setLoading(false)
        }
      },[task.id])
      useEffect(()=>{
        const controller = new AbortController()
        reload(controller.signal)
        return ()=>controller.abort()
      },[reload,task.pr,(task.pullRequests||[]).join('\n')])
      const skill = result?.skill
      const prs = result?.pullRequests || []
      const stateName = {OPEN:'开放',CLOSED:'已关闭',MERGED:'已合并',UNKNOWN:'状态不可用'}
      const reviewName = {APPROVED:'评审通过',CHANGES_REQUESTED:'需修改',REVIEW_REQUIRED:'待评审'}
      const ciName = {passed:'检查通过',pending:'检查进行中',failed:'检查失败'}
      const canOpenExecution = task.run?.sessionId && task.environment && !readOnly
      const handoff = task.prHandoff
      const needsMapping = handoff?.reason==='status_mapping' ||
        handoff?.message==='请在项目设置选择「自测完成」对应的飞书状态'
      const statusOptions = handoff?.statusOptions ||
        project?.feishu?.fields?.find(field=>field.id===project.feishu.mapping?.status)?.options?.map(option=>option.name) || []
      const runHandoff = async payload => {
        if(syncing)return
        setSyncing(true)
        setHandoffError('')
        try {
          const saved=await act(payload,error=>setHandoffError(error.message))
          if(!saved)return
          if(payload.type==='task.pr.ready')await reload()
          const current=saved.tasks?.find(item=>item.id===task.id)
          if(['verified','local'].includes(current?.prHandoff?.state)&&!current.caseGeneration)
            await act({type:'task.case.generate'})
        }finally{setSyncing(false)}
      }
      return h(React.Fragment,null,
        step===1&&h(React.Fragment,null,selftest,
          h('section',{className:'delivery-section task-next'},
            h('div',{className:'row between'},h('div',null,h('strong',null,'自测通过后'),h('p',{className:'muted'},'确认关联 PR 后，提交评审并同步飞书。')),
              h('button',{type:'button',onClick:openReview},'查看 PR 并提交评审')))),
        step===0&&h('section',{className:'delivery-section'},
          h('div',{className:'row between'},h('h2',null,task.stage==='已完成'?'开发已完成':task.run?.state==='submitted'?'开发进度':task.run?.state==='dispatching'?'正在提交开发':'开始开发'),
            startControl,canOpenExecution&&!startControl&&h('button',{className:'primary',onClick:openExecution},'查看开发会话')),
          h('p',{className:'muted'},task.run?.objective||task.description||task.title),
          startError&&h('p',{role:'alert'},startError),
          task.versionConflict&&h('div',{className:'card',role:'alert'},h('h3',null,'任务版本已变更'),h('p',{className:'muted'},'当前任务 · '+task.versionConflict.current.join(' / ')+'；开发环境 · '+task.versionConflict.bound+'（'+(task.environment?.baseBranch||'本地分支')+'）'),h('p',{className:'muted'},task.versionConflict.locked?'已提交开发或关联 PR，保留原目标分支，请先处理现有 PR 的版本迁移。':'尚未提交开发，可保留设计和会话，将共享 worktree 对齐到当前版本。'),!task.versionConflict.locked&&!readOnly&&h('button',{type:'button',disabled:busy,onClick:()=>act({type:'task.version.align',version:task.versionConflict.current[0]})},'对齐到 '+task.versionConflict.current[0])),

          task.run?.goal&&!selftestConfirmed(task)&&h('div',{className:'card','aria-label':'任务监督'},h('h3',null,'任务监督'),h('p',{className:'muted',role:'status'},runPhases[task.run.watch?.phase]||'监督中',' · ',task.run.watch?.detail||'持续检查开发状态'),h('p',{className:'muted'},'Goal '+({active:'推进中',paused:'已暂停',blocked:'已阻塞',complete:'已结束'}[task.run.goal.phase]||'准备中')+' · 自动轮次 '+(task.run.goal.roundsStarted||0)+'/'+(task.run.goal.maxGoalRounds||10)+' · 错误恢复 '+(task.run.watch?.retries||0)+'/2'),h('p',{className:'muted'},'临时错误自动恢复；人工暂停、权限审批和真实阻塞需你处理。')),

          h('details',{className:'delivery-options'},h('summary',null,'模型与开发设置'),
          h('div',{className:'row between'},h('h3',null,'开发模型'),
            h('button',{type:'button',disabled:readOnly||busy||!!task.checkpoint||task.stage==='已完成',onClick:configureModel},
              task.run?.sessionId?'打开模型选择':'配置开发模型')),
          h('p',{className:'muted'},readOnly?'模型选择需要 DSH 原生会话，当前预览无法修改。':task.run?.sessionId?'使用开发会话的模型':'默认使用 DSH 新建会话的模型'),
          restart&&h('button',{type:'button',disabled:busy,onClick:restart},'用新会话重新发起'),
          task.environment?.baseBranch?h('p',{className:'muted'},'开发版本 · '+task.environment.version+' · 目标分支 · '+task.environment.baseBranch):
            !readOnly&&h('form',{className:'row',key:task.targetBranch||'',onSubmit:e=>{
              e.preventDefault();void act({type:'task.targetBranch',branch:new FormData(e.currentTarget).get('branch')})
            }},h('input',{name:'branch','aria-label':'GitHub 目标分支',placeholder:'目标分支 · 按版本自动匹配',defaultValue:task.targetBranch||'',style:{width:'min(100%,260px)'}}),
            h('button',{type:'submit',disabled:busy},'保存目标分支')))),
        step===0&&task.environment?.baseBranch&&h('div',{className:'row'},h('span',{className:'muted'},task.branchSync?.state==='dirty'?'有未提交改动，等待同步目标分支':task.branchSync?.state==='merged'?'已合并目标分支，需重新验证':'开发版本 · '+task.environment.version+' · 目标分支 · '+task.environment.baseBranch),
          !readOnly&&h('button',{disabled:busy||!!task.versionConflict,onClick:()=>act({type:'task.branch.sync'})},'同步目标分支')),
        step===2&&h('section',{className:'delivery-section'},
          h('div',{className:'row between'},h('h2',null,'关联 PR',prs.length ? ' · '+prs.length : ''),h('div',{className:'row'},
            !readOnly && draft===null && h('button',{type:'button',onClick:()=>setDraft((task.pullRequests||[]).join('\n'))},'管理链接'),
            (error||prs.some(pr=>pr.state==='UNKNOWN'))&&h('button',{type:'button',disabled:loading,onClick:()=>reload()},'重试读取 PR'))),
          task.environment?.baseBranch&&h('p',{className:'muted'},'开发版本 · '+task.environment.version+' · 目标分支 · '+task.environment.baseBranch),
          draft!==null && h('form',{onSubmit:async e=>{e.preventDefault();if(await save(draft)){setDraft(null);await reload()}}},
            h('textarea',{className:'pr-editor','aria-label':'GitHub PR 链接',placeholder:'每行一个 GitHub PR 链接',value:draft,onChange:e=>setDraft(e.target.value)}),
            h('div',{className:'row'},h('button',{type:'submit',className:'primary',disabled:busy},'保存链接'),h('button',{type:'button',onClick:()=>setDraft(null)},'取消'))),
          loading && !result && h('p',{className:'section-empty',role:'status'},'正在读取 PR 状态'),
          error && h('p',{role:'alert'},error),
          result && !prs.length && h('p',{className:'section-empty'},'暂无关联 PR。已有 PR 可通过「管理链接」添加。'),
          prs.length>0 && h('ul',{className:'pr-list'},prs.map(pr=>h('li',{key:pr.url},
            h('div',{className:'row between'},h('a',{href:pr.url,target:'_blank',rel:'noreferrer'},pr.title||pr.url.replace('https://github.com/','').replace('/pull/',' #')),
              h('span',{className:'pr-state', 'data-state':pr.state},pr.state==='OPEN'&&pr.isDraft?'草稿':stateName[pr.state]||'状态不可用')),
            h('div',{className:'row muted'},pr.headRefName&&h('span',null,pr.headRefName),reviewName[pr.reviewDecision]&&h('span',null,reviewName[pr.reviewDecision]),ciName[pr.ci]&&h('span',null,ciName[pr.ci])),
            h('div',{className:'row'},
              pr.state!=='UNKNOWN'&&h('a',{href:pr.url+'/files',target:'_blank',rel:'noreferrer'},'查看 PR Diff'),
              !readOnly&&pr.state==='OPEN'&&pr.isDraft&&h('button',{type:'button',disabled:busy||syncing||loading||!!task.checkpoint,onClick:()=>runHandoff({type:'task.pr.ready',url:pr.url})},syncing?'正在提交自测结果…':'自测通过，提交评审'))))),
          handoffError&&h('p',{role:'alert'},handoffError),
          (handoff?.message||syncing)&&h('div',{className:'pr-handoff'},
            h('p',{role:'status'},syncing?'正在处理交付…':needsMapping?'自测已记录，PR 已就绪。请选择飞书要同步到的状态。':handoff.message),
            !readOnly&&!syncing&&task.source&&needsMapping&&statusOptions.length>0&&h('form',{className:'row',onSubmit:e=>{
              e.preventDefault()
              void runHandoff({type:'task.pr.syncReady',selfTestStatus:targetStatus})
            }},
              h('select',{'aria-label':'飞书自测完成状态',value:targetStatus,required:true,onChange:e=>setTargetStatus(e.target.value)},
                h('option',{value:''},'选择飞书状态'),statusOptions.map(status=>h('option',{key:status,value:status},status))),
              h('button',{type:'submit',disabled:busy||!targetStatus},'保存并同步飞书')),
            !readOnly&&!syncing&&task.source&&handoff?.state==='needs_review'&&(!needsMapping||!statusOptions.length)&&
              h('button',{type:'button',disabled:busy,onClick:()=>runHandoff({type:'task.pr.syncReady'})},needsMapping?'读取飞书状态选项':'重试同步飞书'))),
        step===0&&h('details',{className:'delivery-options'},h('summary',null,'改动文件',result?.fileCount ? ' · '+result.fileCount : ''),
          result?.files?.length ? h('ul',{className:'changed-files'},result.files.map(file=>h('li',{key:file},h('code',null,file))))
            : h('p',{className:'section-empty'},'暂无任务代码变更')),
        step===0&&skill&&h('details',{className:'delivery-options'},h('summary',null,'开发技能'),h('p',null,skill.name+' · '+skill.id),h('p',{className:'muted'},skill.description)),
        step===0&&task.deliveryNotes?.implementation&&h('details',{className:'delivery-options'},h('summary',null,'实现说明'),h(TestCaseMarkdown,{text:task.deliveryNotes.implementation})))
    }

    function FeishuSettings({request, saved, previewReadOnly}) {
      const [setup, setSetup] = useState({phase:'unchecked'})
      const [pending, setPending] = useState(false)
      const [error, setError] = useState('')
      const phase = setup.phase
      const inProgress = phase === 'working' || phase === 'register'
      const watching = inProgress || phase === 'authorize'

      useEffect(() => {
        let active = true
        let timer
        async function load() {
          try {
            const next = await request('feishu-setup')
            if (!active) return
            setSetup(next)
            setError('')
            if (['working','register','authorize'].includes(next.phase)) timer = setTimeout(load, 1000)
          } catch (e) {
            if (!active) return
            setError(e.message)
            if (watching) timer = setTimeout(load, 3000)
          }
        }
        load()
        return () => { active = false; clearTimeout(timer) }
      }, [watching])

      async function start(step) {
        setPending(true)
        setError('')
        try {
          setSetup(await request('action', {
            method:'POST',
            headers:{'content-type':'application/json'},
            body:JSON.stringify({type:'feishu.setup', step}),
          }))
        } catch (e) {
          setError(e.message)
        } finally {
          setPending(false)
        }
      }

      const name = ['connected','working'].includes(phase) && setup.name ||
        (phase === 'unchecked' && !setup.error && saved?.status === 'connected' ? saved.name : '')
      const title = name ? '已连接飞书：' + name : '飞书授权'
      const progressLabels = {check:'正在检查飞书连接', install:'正在下载并安装 lark-cli', initialize:'正在准备飞书应用', authorize:'正在生成授权二维码', complete:'正在验证用户授权'}
      const labels = {missing:'尚未安装 lark-cli', needsApp:'待初始化飞书应用', needsAuthorization:'待授权', unchecked:'待检查'}
      const label = phase === 'working' ? progressLabels[setup.action] : phase === 'register' ? '等待飞书应用初始化' : labels[phase]
      const primaryStep = {missing:'install', needsApp:'initialize', needsAuthorization:'authorize'}[phase]
      const primaryLabel = {missing:'安装 lark-cli', needsApp:'初始化飞书应用', needsAuthorization:'授权飞书'}[phase]
      const control = (label, step, primary) => h('button', {type:'button', className:primary?'primary':undefined, disabled:pending, onClick:()=>start(step)}, label)
      return h('section', {className:'card feishu-settings','aria-label':'飞书连接'},
        h('h2',null,title),
        label && h('p',{className:'muted',role:'status'},label),
        (error || setup.error) && h('p',{role:'alert'},error || setup.error),
        setup.url && ['register','authorize'].includes(phase) && h('div',{className:'feishu-challenge'},
          setup.qr && h('img',{src:setup.qr,alt:phase==='register'?'飞书应用初始化二维码':'飞书授权二维码',width:168,height:168}),
          h('div',null,
            h('a',{href:setup.url,target:'_blank',rel:'noreferrer'},phase==='register'?'在飞书初始化应用 ↗':'在飞书授权 ↗'),
            h('p',{className:'muted'},phase==='register'?'完成后将在此处更新状态。':'在飞书完成授权后，返回确认。'),
            phase==='authorize' && !previewReadOnly && control('我已完成授权','complete',true))),
        !previewReadOnly && !inProgress && phase!=='authorize' && h('div',{className:'row feishu-controls'},
          primaryStep && control(primaryLabel,primaryStep,true),
          phase==='connected' && control('重新授权','authorize',false),
          control('检查本机授权','check',!primaryStep && phase!=='connected')))
    }

    function App({service,conversation,activeSession,previewReadOnly=false}) {
      const mainRef=useRef(null),startLock=useRef(false),handledSession=useRef(''),refreshRequest=useRef(null)
      const [hideCompleted,setHideCompleted]=useState(()=>{try{return localStorage.getItem('rd-ai-workbench.hideCompleted')!=='false'}catch{return true}})
      const toggleCompleted=()=>setHideCompleted(value=>{const next=!value;try{localStorage.setItem('rd-ai-workbench.hideCompleted',String(next))}catch{}return next})
      const [taskSort,setTaskSort]=useState('status')
      const [modelSession,setModelSession]=useState(null)
      const [startError,setStartError]=useState(null)
      const [checkingOut,setCheckingOut]=useState(false),[checkoutError,setCheckoutError]=useState('')
      const [pickingRepo,setPickingRepo]=useState(false),[repoPickError,setRepoPickError]=useState('')
      const [repoPath,setRepoPath]=useState(''),[repoInfo,setRepoInfo]=useState({status:'empty'}),[githubDraft,setGithubDraft]=useState('')
      const [feishuLink,setFeishuLink]=useState(''),[pickedTable,setPickedTable]=useState(''),[tableLookup,setTableLookup]=useState(null)
      const [data,setData]=useState({projects:[],tasks:[]}),[scope,setScope]=useState({page:'tasks'}),[selected,setSelected]=useState(''),[selectedStep,setSelectedStep]=useState(null),[projectTab,setProjectTab]=useState('版本'),[form,setForm]=useState(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[draft,setDraft]=useState(''),[editing,setEditing]=useState(false),[search,setSearch]=useState(''),[chat,setChat]=useState(false)
      const request=async(path,init)=>{const r=await fetch('/api/rd-ai-workbench/'+path,init),d=await r.json();if(!r.ok)throw Error(d.error||`HTTP ${r.status}`);return d}
      const [projectSync,setProjectSync]=useState(null)
      const [refreshResult,setRefreshResult]=useState({phase:'loading'})
      const refresh=async(initial=false)=>{
        if(busy||refreshRequest.current)return
        const controller=new AbortController()
        const timeout=setTimeout(()=>controller.abort('timeout'),300000)
        refreshRequest.current=controller
        setRefreshResult({phase:'loading'})
        try {
          const cached=await request('state',{signal:controller.signal,cache:'no-store'})
          if(initial&&!controller.signal.aborted)setData(cached)
          const state=previewReadOnly?cached:await request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'feishu.syncAll'}),signal:controller.signal})
          controller.signal.throwIfAborted()
          setData(state)
          const results=state.syncSummary?.results||[]
          const failed=results.filter(r=>!r.ok)
          const message=previewReadOnly?'只读预览，未同步飞书':failed.length
            ? failed.map(r=>r.name+'：'+r.error).join('；')
            :results.length?'已同步全部 '+results.length+' 个项目':'已刷新，暂无绑定飞书表格的项目'
          setRefreshResult({phase:failed.length?'partial':'done',message})
          setNotice(message)
        } catch(error) {
          if(refreshRequest.current!==controller)return
          const message=controller.signal.reason==='timeout'?'刷新超时，请重试':error.message
          setRefreshResult({phase:'error',message})
          if(initial)setNotice(message)
        } finally {
          clearTimeout(timeout)
          if(refreshRequest.current===controller)refreshRequest.current=null
        }
      }
      useEffect(()=>{
        refresh(true)
        return()=>{
          refreshRequest.current?.abort()
          refreshRequest.current=null
        }
      },[])
      const hasWatchedRuns=data.tasks.some(task=>(task.run?.watch||task.sessions?.some(s=>s.phase==='设计'&&s.outputPath)||['requested','dispatching','deploying'].includes(task.selftestRequest?.state))&&task.stage!=='已完成')
      useEffect(()=>{
        if(previewReadOnly||busy||refreshResult.phase==='loading'||!hasWatchedRuns)return
        const controller=new AbortController()
        let pending=false
        const timer=setInterval(async()=>{
          if(pending||refreshRequest.current)return
          pending=true
          try {
            const state=await request('state',{signal:controller.signal})
            if(!controller.signal.aborted&&!refreshRequest.current)setData(state)
          } catch {} finally {pending=false}
        },3000)
        return()=>{clearInterval(timer);controller.abort()}
      },[previewReadOnly,busy,hasWatchedRuns,refreshResult.phase==='loading'])
      const lookupUrl=feishuLink.trim()
      const configuredUrl=form?.kind==='project'?form.tableUrl:''
      const rememberedTable=form?.kind==='project'&&configuredUrl===lookupUrl&&
        (form.feishu?.tableId||URL.canParse(configuredUrl)&&new URL(configuredUrl).searchParams.get('table'))
      const listing=tableLookup?.url===lookupUrl?tableLookup:null
      const bindingUrl=listing?.tables?.find(table=>table.id===pickedTable)?.url||
        (rememberedTable&&!listing?.tables?configuredUrl:'')
      const needsTable=!!lookupUrl&&!bindingUrl
      useEffect(()=>{
        if(form?.kind!=='project'||!lookupUrl||previewReadOnly)return
        const controller=new AbortController()
        const timer=setTimeout(async()=>{
          try{
            const {tables,selectedId}=await request('action',{
              method:'POST',headers:{'content-type':'application/json'},
              body:JSON.stringify({type:'feishu.tables',url:lookupUrl}),signal:controller.signal,
            })
            if(controller.signal.aborted)return
            setPickedTable(selectedId||(tables.length===1?tables[0].id:''))
            setTableLookup({url:lookupUrl,tables})
          }catch(error){
            if(!controller.signal.aborted)setTableLookup({url:lookupUrl,error:error.message})
          }
        },350)
        return()=>{clearTimeout(timer);controller.abort()}
      },[form?.kind,lookupUrl,previewReadOnly])
      useEffect(()=>{
        if(form?.kind!=='project')return
        let cancelled=false
        setRepoInfo({status:repoPath.trim()?'loading':'empty'})
        if(!repoPath.trim())return
        const timer=setTimeout(async()=>{
          try{const result=await request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'project.inspect',repo:repoPath.trim()})});if(!cancelled)setRepoInfo({...result.repository,status:'ready'})}
          catch(e){if(!cancelled)setRepoInfo({status:'error',error:e.message})}
        },400)
        return()=>{cancelled=true;clearTimeout(timer)}
      },[repoPath,form?.kind,form?.id])
      const task=data.tasks.find(t=>t.id===selected),project=data.projects.find(p=>p.id===(task?.projectId||scope.projectId))
      const currentStep=task?currentTaskStep(task):0
      const step=selectedStep??currentStep
      useEffect(()=>{if(mainRef.current)mainRef.current.scrollTop=0},[selected,scope,projectTab,step])
      useEffect(()=>{if(!form)return;const close=e=>{if(e.key==='Escape'&&!checkingOut)setForm(null)};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close)},[form,checkingOut])
      const action=async (a,onError)=>{setBusy(true);try{const result=await request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(a)});setData(result);setNotice(a.type==='feishu.sync'?'飞书任务已同步':'已保存');return result}catch(e){onError?.(e);setNotice(e.message);try{setData(await request('state'))}catch{}return false}finally{setBusy(false)}}
      const syncProject=async (project,type='feishu.sync')=>{
        const sync=type==='feishu.sync'
        setProjectSync({id:project.id,pending:type,message:sync?'正在读取飞书任务…':'正在检查飞书字段…'})
        const result=await action({type,projectId:project.id},error=>{
          setProjectSync({id:project.id,error:true,message:(sync?'同步失败。':'检查失败。')+error.message})
        })
        if(!result)return
        const count=result.projects.find(p=>p.id===project.id)?.feishu?.lastSync?.count??0
        setProjectSync({id:project.id,message:sync
          ? (count?`同步完成，共 ${count} 项任务`:'同步完成，没有任务符合当前负责人和筛选规则')
          : '字段映射检查完成'})
      }
      const startTask=async (t,mode='direct')=>{
        if(startLock.current)return
        startLock.current=true;setBusy(true)
        setStartError(null)
        try{
          if(typeof service?.ensureSession!=='function')throw Error('当前 DSH 版本不支持任务会话，请升级宿主后重试')
          const configure=mode==='configure'
          if(configure&&t.run?.sessionId)return await openRun(t,true)
          const prepared=t.run?.state==='prepared'&&!t.run.needsPrepare&&!t.versionConflict&&(configure||(t.run.mode===mode&&(mode!=='design'||draft===t.run.design))) ? data :
            await request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
              type:'task.prepare',taskId:t.id,version:scope.version,mode,design:mode==='design'?draft:undefined,
            })})
          setData(prepared)
          const task=prepared.tasks.find(x=>x.id===t.id)
          if(['submitted','dispatching'].includes(task.run.state))throw Error('任务已提交或正在核对提交结果，请查看任务会话')
          const sessionId=await service.ensureSession({folder:task.environment.path,sessionId:task.run.sessionId})
          if(!sessionId)throw Error('会话创建未完成，可点击继续提交重试')
          if(configure){
            const bound=await request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'task.session.prepare',taskId:t.id,sessionId})})
            setData(bound);setChat(sessionId);setModelSession({id:sessionId});return
          }
          const result=await request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'task.dispatch',taskId:t.id,runId:task.run.id,sessionId})})
          setData(result);setSelected(t.id);setDraft(task.design||template);setEditing(false);setSelectedStep(null);setChat(sessionId);setModelSession(null);setNotice('任务已提交，开发过程与人工确认请在右侧原生会话中查看')
        }catch(e){
          if(selected!==t.id)openTask(t)
          setStartError({id:t.id,message:e.message});setSelectedStep(1)
          try{setData(await request('state'))}catch{}
        }
        finally{startLock.current=false;setBusy(false)}
      }
      const openRun=async (t,configure=false)=>{
        try {
          if(!service?.ensureSession)throw Error('当前宿主不支持打开任务会话')
          const sessionId=await service.ensureSession({folder:t.environment?.path,sessionId:t.run.sessionId})
          if(sessionId!==t.run.sessionId)throw Error('原任务执行会话不可用')
          if(selected!==t.id)openTask(t)
          if(configure)setSelectedStep(1)
          setModelSession(configure?{id:sessionId}:null)
          setChat(sessionId)
          return true
        } catch(e){setNotice(e.message);return false}
      }
      const openDesignChat=async()=>{
        if(startLock.current)return
        startLock.current=true;setBusy(true)
        try {
          if(!service?.ensureSession)throw Error('当前宿主不支持任务会话')
          const prepared=await request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'design.prepare',taskId:task.id,version:scope.version})})
          setData(prepared)
          const current=prepared.tasks.find(t=>t.id===task.id)
          const previous=current.sessions?.findLast(x=>x.phase==='设计'&&x.cwd===current.environment.path)
          const sessionId=await service.ensureSession({folder:current.environment.path,sessionId:previous?.id})
          if(!sessionId)throw Error('设计会话尚未就绪，请重试')
          if(!await act({type:'session.design',sessionId}))return
          setChat(sessionId)
        } catch(e){setNotice(e.message)}
        finally{startLock.current=false;setBusy(false)}
      }
      const button=(text,onClick,primary=false,extra={})=>h('button',{type:'button',disabled:busy,onClick,className:primary?'primary':'',...extra},text)
      const go=(projectId,version)=>{setScope({page:'tasks',projectId,version});setSelected('');setSearch('');setProjectTab('版本');setChat(false)}
      useEffect(()=>{
        if(task?.designAdoption?.state==='adopted'&&(draft===template||draft===task.designAdoption.previousDesign||!editing)){
          setDraft(task.design||template);setEditing(false)
        }
      },[task?.designAdoption?.state,task?.id])
      const showChat=chat&&(activeSession===undefined||activeSession===chat)
      useEffect(()=>{
        if(!selected||!task||!['dispatching','running'].includes(task.caseGeneration?.state))return
        const timer=setInterval(()=>action({type:'task.case.poll',taskId:selected}),2000)
        return()=>clearInterval(timer)
      },[selected,task?.caseGeneration?.state])
      const current=data.tasks.filter(t=>t.source?.inCurrentQuery!==false)
      const tasksFor=p=>current.filter(t=>t.projectId===p.id)
      const versionsFor=p=>[...new Set([...(p.versions||[]).map(v=>v.name),...tasksFor(p).flatMap(versionsOf)])].sort((a,b)=>{
        const active=v=>tasksFor(p).some(t=>versionsOf(t).includes(v)&&t.stage!=='已完成')
        return Number(active(b))-Number(active(a))
      })
      const act=(a,onError)=>action({taskId:selected,...a},onError)
      const resumeTask=async t=>{if(await openRun(t))await action({type:'task.resume',taskId:t.id})}
      const openTask=t=>{setSelected(t.id);setDraft(t.design||template);setSelectedStep(null);setEditing(false);setModelSession(null);setChat(false)}
      const openDelivery=(t,step)=>{openTask(t);setSelectedStep(step+1===currentTaskStep(t)?null:step+1)}
      const sessionTask=activeSession&&data.tasks.find(t=>t.run?.sessionId===activeSession||t.sessions?.some(s=>s.id===activeSession))
      useEffect(()=>{
        if(!activeSession||handledSession.current!==activeSession)handledSession.current=''
        if(!sessionTask||handledSession.current===activeSession)return
        handledSession.current=activeSession
        setScope({page:'tasks',projectId:sessionTask.projectId,version:versionsOf(sessionTask)[0]})
        setSearch('')
        if(selected!==sessionTask.id)openTask(sessionTask)
        setChat(activeSession)
      },[activeSession,sessionTask,selected])
      const checkoutRepo=async()=>{
        setCheckingOut(true);setCheckoutError('')
        try{
          const {repository}=await request('action',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'project.checkout',repo:repoPath.trim(),github:githubDraft.trim()})})
          setRepoPath(repository.repo);setRepoInfo({...repository,status:'ready'});setNotice('Checkout 完成，项目目录已更新')
        }catch(error){setCheckoutError(error.message)}
        finally{setCheckingOut(false)}
      }
      const pickRepo=async()=>{
        setCheckoutError('')
        setPickingRepo(true);setRepoPickError('')
        try{const path=await service.pickDirectory();if(path)setRepoPath(path)}
        catch(error){setRepoPickError(error.message||'无法打开目录选择窗口，请重试')}
        finally{setPickingRepo(false)}
      }
      const openProject=p=>{setCheckoutError('');setRepoPickError('');setFeishuLink(p?.feishu?.tableUrl||'');setPickedTable('');setTableLookup(null);setRepoPath(p?.repo||'');setGithubDraft(p?.github||'');setRepoInfo({status:p?.repo?'loading':'empty'});setForm({kind:'project',...p,tableUrl:p?.feishu?.tableUrl||'',projectField:p?.feishu?.projectField||'',projectValue:p?.feishu?.projectValue||'',projectOperator:p?.feishu?.projectOperator||(p?.feishu?.projectField?'equals':'contains')})}
      const tabs=(names,value,set)=>h('div',{className:'tabs'},names.map(name=>button(name,()=>set(name),false,{key:name,className:value===name?'active':''})))
      const stats=ts=>h('div',{className:'stats'},[['任务总数',ts.length],['进行中',ts.filter(t=>['设计中','待开发','开发中','待自测','待评审','待生产验证'].includes(t.stage)).length],['需我处理',ts.filter(needsAttention).length],['已完成',ts.filter(t=>t.stage==='已完成').length]].map(([label,count])=>h('div',{className:'stat',key:label},h('strong',null,count),h('span',{className:'muted'},label))))
      const progress=ts=>h('div',{className:'progress'},h('span',{style:{width:(ts.length?ts.filter(t=>t.stage==='已完成').length/ts.length*100:0)+'%'}}))
      const matches=t=>!search||[t.title,...versionsOf(t)].join(' ').toLowerCase().includes(search.toLowerCase())
      const visibleTask=t=>!hideCompleted||t.stage!=='已完成'||needsAttention(t)
      const statusRank=t=>needsAttention(t)?-1:Math.max(0,stages.indexOf(t.stage))
      const updatedAt=t=>Number(new Date(t.history?.at(-1)?.at||t.source?.updatedAt||t.source?.syncedAt||0))||0
      const sortTasks=ts=>[...ts].sort((a,b)=>taskSort==='status'?statusRank(a)-statusRank(b):updatedAt(b)-updatedAt(a))
      const visibleVersionsFor=p=>versionsFor(p).filter(v=>{
        const ts=tasksFor(p).filter(t=>versionsOf(t).includes(v))
        return !hideCompleted||!ts.length||ts.some(visibleTask)
      })
      const runLabel=t=>runPhases[t.run?.watch?.phase]||(t.run?.state==='submitted'?'已提交 · Skill 执行':t.run?.state==='dispatching'?'提交待核对':t.run?.state==='prepared'?'待提交 · 环境已就绪':t.archive?'设计已归档':t.design?'已有设计草稿':'可直接开始，无需设计')
      const taskActions = t => {
        if(t.stage==='已完成')return button('查看详情',()=>openTask(t))
        if(needsAttention(t))return h(React.Fragment,null,
          button('查看问题',()=>openTask(t)),
          !previewReadOnly&&resumable(t)&&button('继续开发',()=>resumeTask(t),true,{disabled:busy}))
        if(developmentComplete(t)){
          const reviewStarted=!!t.prHandoff||['待评审','待生产验证'].includes(t.stage)
          return button(reviewStarted?'查看交付':'部署自测',()=>openDelivery(t,reviewStarted?2:1),true)
        }
        if(t.stage==='开发中'||['submitted','dispatching'].includes(t.run?.state))
          return button(t.run?.sessionId&&!previewReadOnly?'查看开发会话':'查看开发进度',
            ()=>t.run?.sessionId&&!previewReadOnly?openRun(t):openDelivery(t,0),true)
        return h(React.Fragment,null,
          button('细化需求',()=>openTask(t)),
          button('直接开发',()=>startTask(t),true,{disabled:busy||previewReadOnly,title:'以任务描述为目标，启动独立开发环境'}))
      }
      const table=items=>{
        const tasks=sortTasks(items.filter(t=>visibleTask(t)&&matches(t)))
        if(!tasks.length)return h('div',{className:'empty'},items.length?'没有符合筛选条件的任务，可关闭「隐藏已完成」查看全部。':'此版本暂无任务。可以添加任务，或从飞书同步。')
        return h('div',{className:'task-table'},
          h('div',{className:'task-row task-head'},['任务 / 设计','研发状态','优先级','操作'].map(label=>h('span',{key:label},label))),
          tasks.map(t=>h('div',{key:t.id,className:'task-row'},
            button(h('span',{className:'task-title'},t.title,h('span',{className:'muted',style:{display:'block'}},runLabel(t))),
              ()=>openTask(t),false,{className:'task-open','aria-label':t.title}),
            h('div',{className:'task-status-stack'},h(TaskStatus,{task:t}),h(FeishuTaskStatus,{task:t})),h('span',{className:'muted'},t.priority),
            h('div',{className:'task-actions'},taskActions(t)))))
      }
      const grouped=p=>visibleVersionsFor(p).map(v=>{const ts=tasksFor(p).filter(t=>versionsOf(t).includes(v)&&matches(t)&&visibleTask(t));return h('details',{className:'group',key:v,open:ts.some(t=>t.stage!=='已完成')||!ts.length},h('summary',null,v,h('span',{className:'muted'},ts.length+' 项')),table(ts))})
      const field=(label,name,placeholder='',type='text')=>h('label',{key:name},label,h('input',{name,type,defaultValue:form?.[name]||'',placeholder,required:['name','repo','title','version','question','resume','answer','sessionId'].includes(name)}))
      const submit=async e=>{e.preventDefault();const values=Object.fromEntries(new FormData(e.currentTarget)),kind=form.kind;if(kind==='project'){if(needsTable)return;values.tableUrl=bindingUrl}const a=kind==='project'?{type:'project.save',id:form.id,...values}:kind==='version'?{type:'version.create',projectId:scope.projectId,...values}:kind==='task'?{type:'task.create',...values}:kind==='answer'?{type:'checkpoint.resolve',taskId:selected,checkpointId:form.checkpointId,...values}:kind==='remote'?{type:'feishu.preview',taskId:selected,...values}:{type:kind==='checkpoint'?'checkpoint.create':'session.link',taskId:selected,...values};const result=await action(a);if(!result)return;setForm(null);if(kind==='project'){
        const saved=form.id?result.projects.find(p=>p.id===form.id):result.projects.find(p=>!data.projects.some(previous=>previous.id===p.id))
        const previous=data.projects.find(p=>p.id===saved?.id)?.feishu
        const filterChanged=['projectField','projectValue','projectOperator'].some(key=>previous?.[key]!==saved?.feishu?.[key])
        if(saved?.feishu?.tableUrl&&(!saved.feishu.lastSync||filterChanged)){
          go(saved.id)
          setProjectTab('项目设置')
          await syncProject(saved)
        }
      }}
      const formView=form&&h('div',{className:'modal'},h('form',{className:'dialog',role:'dialog','aria-modal':true,'aria-label':'编辑表单',onSubmit:submit,key:form.kind+(form.id||'')},h('div',{className:'row between'},h('h2',null,{project:form.id?'项目设置':'新建项目',version:'新建版本',task:'添加任务',checkpoint:'添加确认点',answer:'确认设计结论',session:'关联 Session',remote:'预览飞书状态写回'}[form.kind]),button('关闭',()=>setForm(null),false,{disabled:checkingOut})),
        form.kind==='project'?h(React.Fragment,null,field('项目名称','name'),field('项目简介','description'),h('div',null,h('label',{htmlFor:'project-repo'},'本地 Git 仓库'),h('div',{style:{display:'flex',gap:8,alignItems:'center'}},h('input',{id:'project-repo',name:'repo',value:repoPath,readOnly:true,required:true,placeholder:'请选择本地仓库文件夹',style:{flex:1,minWidth:0}}),button(pickingRepo?'选择中…':'选择文件夹',pickRepo,false,{disabled:checkingOut||pickingRepo||typeof service?.pickDirectory!=='function',style:{flexShrink:0}})),repoPickError&&h('p',{className:'muted',role:'alert'},repoPickError),typeof service?.pickDirectory!=='function'&&h('p',{className:'muted'},'请在 DSH Desktop 中选择本地仓库文件夹')),h('label',null,'GitHub 仓库',h('input',{name:'github',value:repoInfo.remoteName?repoInfo.remoteUrl:githubDraft,readOnly:checkingOut||!!repoInfo.remoteName||repoInfo.status==='loading',placeholder:'https://github.com/owner/repo',onChange:e=>setGithubDraft(e.target.value)})),repoInfo.status==='error'&&h('div',null,h('div',{className:'row'},h('p',{className:'muted'},'所选目录不是可用的仓库，可通过 GitHub 地址拉取到此目录下。'),button(checkingOut?'正在 Checkout…':'Checkout',checkoutRepo,true,{disabled:checkingOut||previewReadOnly||!githubDraft.trim()||!repoPath.trim()})),checkingOut&&h('p',{className:'muted',role:'status'},'正在拉取仓库，完成后自动更新项目目录，请稍候…'),checkoutError&&h('p',{className:'muted',role:'alert'},checkoutError)),h('p',{className:'muted','aria-live':'polite'},repoInfo.status==='loading'?'正在读取本地 Git 配置…':repoInfo.status==='error'?'请选择已有仓库，或填写 GitHub 地址后点击 Checkout':repoInfo.remoteName?'已从本地 '+repoInfo.remoteName+' 读取，跟随 Git 配置，不可在此修改':repoInfo.status==='ready'?'本地尚未配置 remote，可手动填写仓库地址':''),h('label',null,'飞书链接',h('input',{value:feishuLink,placeholder:'https://…feishu.cn/wiki/…',onChange:e=>{
          setFeishuLink(e.target.value)
          if(e.target.value.trim()!==lookupUrl){setPickedTable('');setTableLookup(null)}
        }})),
        listing?.tables?.length>0&&h('label',null,'任务数据表',h('select',{'aria-label':'任务数据表',value:pickedTable,required:true,onChange:e=>setPickedTable(e.target.value)},
          h('option',{value:'',disabled:true},'选择数据表'),
          listing.tables.map(table=>h('option',{key:table.id,value:table.id},table.name)))),
        lookupUrl&&h('p',{className:'muted',role:listing?.error?'alert':'status'},
          listing?.error||(!listing?'正在读取飞书数据表…':!listing.tables.length?'没有可访问的数据表':'')),h('div',{className:'filter-heading'},h('h3',null,'任务筛选'),h('span',{className:'muted'},'可选')),h('div',{className:'filter-rule'},h('input',{'aria-label':'筛选字段',name:'projectField',list:'project-filter-fields',defaultValue:form.projectField,placeholder:'字段，如涉及产品线'}),h('select',{'aria-label':'筛选条件',name:'projectOperator',defaultValue:form.projectOperator},h('option',{value:'contains'},'包含'),h('option',{value:'equals'},'等于')),h('input',{'aria-label':'筛选值',name:'projectValue',defaultValue:form.projectValue,placeholder:'值，如 DSH'})),h('datalist',{id:'project-filter-fields'},(form.feishu?.fields||[]).filter(f=>['text','select'].includes(f.type)).map(f=>h('option',{key:f.id,value:f.name}))),h('p',{className:'muted',style:{marginTop:10}},'自动拉取飞书授权用户的任务；留空时不额外筛选。'),form.feishu?.fields?.find(f=>f.id===form.feishu.mapping?.status)?.options?.length>0&&h('label',null,'PR 就绪时的飞书状态',h('select',{name:'selfTestStatus',defaultValue:form.feishu.selfTestStatus||''},h('option',{value:''},'自动选择（自测完成或待评审）'),form.feishu.fields.find(f=>f.id===form.feishu.mapping.status).options.map(o=>h('option',{key:o.name,value:o.name},o.name))))):
        form.kind==='version'?h(React.Fragment,null,field('版本名称','name','v1.0'),field('版本目标','description'),field('计划发布日期','targetDate','','date')):
        form.kind==='task'?h(React.Fragment,null,h('label',null,'所属项目',h('select',{name:'projectId',defaultValue:scope.projectId||data.projects[0]?.id,required:true},data.projects.map(p=>h('option',{key:p.id,value:p.id},p.name)))),h('label',null,'开发版本',h('input',{name:'version',list:'workbench-versions',required:true,defaultValue:scope.version||'',placeholder:'选择已有版本或输入 v1.0'})),h('datalist',{id:'workbench-versions'},[...new Set(data.projects.flatMap(versionsFor))].map(v=>h('option',{key:v,value:v}))),field('任务标题','title'),h('label',null,'类型',h('select',{name:'kind'},h('option',null,'需求'),h('option',null,'Bug'))),h('label',null,'优先级',h('select',{name:'priority',defaultValue:'P1'},['P0','P1','P2'].map(x=>h('option',{key:x},x))))):
        form.kind==='checkpoint'?h(React.Fragment,null,field('需要你确认的事项','question'),field('确认后的下一步 / 恢复点','resume')):form.kind==='answer'?h(React.Fragment,null,h('p',null,task.checkpoint.question),h('p',{className:'muted'},task.checkpoint.resume),field('处理结论','answer')):form.kind==='remote'?h('label',null,'目标飞书业务状态',h('select',{name:'status',required:true},(project.feishu.fields?.find(f=>f.id===project.feishu.mapping?.status)?.options||[]).map(o=>h('option',{key:o.name,value:o.name},o.name)))):h(React.Fragment,null,field('DSH Session ID','sessionId'),h('label',null,'协作阶段',h('select',{name:'phase'},h('option',null,'设计'),h('option',null,'开发')))),h('div',{className:'row'},h('button',{type:'submit',disabled:busy||(form.kind==='project'&&(needsTable||!repoPath.trim()||pickingRepo||checkingOut||repoInfo.status!=='ready')),className:'primary'},'保存'),button('取消',()=>setForm(null),false,{disabled:checkingOut}))))
      const connections=p=>h('section',{className:'card'},h('div',{className:'row between'},h('h2',null,'项目设置'),!previewReadOnly&&button('编辑项目设置',()=>openProject(p))),h('h3',{style:{marginTop:22}},'本地目录'),h('p',{className:'path'},p.repo),h('h3',{style:{marginTop:22}},'GitHub'),h('p',null,p.github?h('a',{href:p.github,target:'_blank',rel:'noreferrer'},p.github):'尚未设置 GitHub 仓库'),h('h3',{style:{marginTop:22}},'飞书任务来源'),h('p',{className:'muted'},p.feishu?.title||p.feishu?.tableName||'绑定项目任务表格，按负责人拉取'),p.feishu?.projectField&&h('p',{className:'muted'},'项目筛选：'+p.feishu.projectField+(p.feishu.projectOperator==='contains'?' 包含 ':' 等于 ')+p.feishu.projectValue),p.feishu?.tableUrl?h('p',null,h('a',{href:p.feishu.tableUrl,target:'_blank',rel:'noreferrer'},'打开绑定的飞书表格 ↗')):h('p',{className:'muted'},'尚未绑定'),h('p',{className:'muted'},p.feishu?.lastSync?`上次同步 ${new Date(p.feishu.lastSync.at).toLocaleString()} · ${p.feishu.lastSync.count} 项`:'尚未同步'),previewReadOnly
          ? h('p',{className:'muted'},'只读预览 · 在 DSH Desktop 中同步')
          : h(React.Fragment,null,
            h('div',{className:'row',style:{marginTop:18}},
              button(projectSync?.id===p.id&&projectSync.pending==='feishu.sync'?'正在同步…':'同步',()=>syncProject(p),true,{disabled:busy||!p.feishu?.tableUrl}),
              button(projectSync?.id===p.id&&projectSync.pending==='feishu.inspect'?'正在检查…':'检查字段映射',()=>syncProject(p,'feishu.inspect'),false,{disabled:busy||!p.feishu?.tableUrl})),
            projectSync?.id===p.id&&h('p',{role:projectSync.error?'alert':'status'},projectSync.message)),p.feishu?.mapping&&h('details',{style:{marginTop:20}},h('summary',null,'字段映射与同步信息'),h('pre',null,Object.entries(p.feishu.mapping).map(([key,id])=>key+' → '+(p.feishu.fields?.find(f=>f.id===id)?.name||id)).join('\n'))))
      const taskView=task&&h(React.Fragment,null,button('← 返回任务列表',()=>{setSelected('');setChat(false)}),h('div',{className:'hero',style:{marginTop:20}},h('p',{className:'muted'},project?.name+' / '+versionsOf(task).join(' · ')),h('h1',null,task.title),h('div',{className:'row',style:{marginTop:12}},h(TaskStatus,{task}),h('span',{className:'muted'},task.priority),h(FeishuTaskStatus,{task}))),
        ['failed','conflict','pending'].includes(task.statusSync?.state)&&h('section',{className:'card',role:'status'},
          h('p',null,task.statusSync.message||'等待同步研发阶段到飞书。'),
          !previewReadOnly&&h('div',{className:'row'},
            task.statusSync.state==='conflict'
              ?button('采用飞书状态',()=>act({type:'task.status.acceptFeishu'}),false,{disabled:busy})
              :button('重试同步飞书',()=>act({type:'task.status.retry'}),false,{disabled:busy}))),
        task.checkpoint&&h('section',{className:'card'},h('div',{className:'row between'},h('div',null,h('h3',null,'需要你确认'),h('p',null,task.checkpoint.question)),button('填写结论',()=>setForm({kind:'answer',checkpointId:task.checkpoint.id}),true))),h('div',{className:'delivery-steps',role:'group','aria-label':'任务流程'},
          taskSteps.map((label,index)=>button(label,()=>setSelectedStep(index===currentStep?null:index),false,{
            key:label,disabled:false,'aria-pressed':step===index,'aria-current':currentStep===index?'step':undefined,
          }))),
        step!==currentStep&&h('div',{className:'row task-next'},h('span',null,'当前进度 · '+taskSteps[currentStep]),
          button('回到当前步骤',()=>setSelectedStep(null))),
        task.intervention&&!task.checkpoint&&h('section',{className:'card',role:'status'},h('h3',null,'需人工介入'),h('p',{className:'muted'},task.intervention.reason)),
        !selftestConfirmed(task)&&task.run?.watch&&h('div',{className:'row between','aria-live':'polite'},
          h('span',null,runLabel(task),task.run.watch.detail&&task.intervention?.reason!==task.run.watch.detail?' · '+task.run.watch.detail:''),
          !previewReadOnly&&attentionPhases.includes(task.run.watch.phase)&&h('div',{className:'row'},
            button('打开原会话',()=>openRun(task)),
            resumable(task)&&button('继续开发',()=>resumeTask(task),true,{disabled:busy}))),
        step===0?h('section',{className:'design-panel'},
          h('div',{className:'row between panel-heading'},
            h('h2',null,'设计文档'),
            h('div',{className:'row'},
              button(editing?'预览':'编辑',()=>setEditing(!editing)),
              editing&&button('保存草稿',()=>act({type:'design.save',design:draft}),false,{disabled:busy||draft===task.design||draft===template}),
              !showChat&&(task.run?.sessionId
                ? button('查看执行会话',()=>openRun(task))
                : button(task.sessions?.some(s=>s.phase==='设计')?'继续设计讨论':'开始设计讨论',openDesignChat,true,{disabled:busy||previewReadOnly||!!task.checkpoint})))),
          task.description&&h('details',{className:'requirement'},h('summary',{className:'muted'},'原始需求'),h('pre',null,task.description)),
          task.sessions?.findLast(s=>s.phase==='设计'&&s.cwd===task.environment?.path&&['failed','dispatching'].includes(s.state))&&h('div',{className:'requirement',role:'alert'},h('p',{className:'muted'},'设计启动未完成，请重试。工作台会先核对原会话，避免重复发送。'),button('重试设计',openDesignChat)),
          task.designResumeError&&h('p',{role:'alert'},'确认已保存。自动续聊失败：'+task.designResumeError),
          task.designWatch&&h('p',{className:'muted',role:'status'},'设计会话 · '+(runPhases[task.designWatch.phase]||task.designWatch.phase)+(task.designWatch.detail?' · '+task.designWatch.detail:'')),
          task.designProposal&&h('section',{className:'card',style:{marginBlock:16}},
            h('div',{className:'row between'},h('h3',null,'AI 设计方案待采纳'),
              button('采纳到设计文档',async()=>{
                const saved=await act({type:'design.accept',digest:task.designProposal.digest,revision:task.designRevision||0})
                if(saved){setDraft(saved.tasks.find(t=>t.id===task.id).design);setEditing(false)}
              },true,{disabled:busy||previewReadOnly||(draft!==template&&draft!==(task.design||'')),title:'请先保存尚未保存的手动编辑'})),
            h(Markdown,{text:task.designProposal.markdown})),
          editing
            ? h('textarea',{'aria-label':'设计文档',value:draft,onChange:e=>setDraft(e.target.value)})
            : draft.trim()&&draft!==template ? h(Markdown,{text:draft}) : task.design?null:h('div',{className:'design-guide'},h('p',{className:'muted'},'AI 会根据原始需求起草方案。采纳文档后，即可开始开发。')),
          draft.trim()&&draft!==template&&!['submitted','dispatching'].includes(task.run?.state)&&h('footer',{className:'design-submit'},
            button(task.run?.state==='prepared'?'继续提交开发':'提交设计并开始开发',()=>startTask(task,'design'),true,{disabled:busy||!!task.checkpoint||task.stage==='已完成'||!draft.trim()||draft===template})),
          task.archive&&h('details',{className:'archive-path'},h('summary',{className:'muted'},'归档位置 · 修订 '+task.archive.revision),h('p',{className:'path'},task.archive.path))):
        h(Delivery,{key:'delivery-'+task.id,project,step:step-1,openReview:()=>setSelectedStep(currentStep===3?null:3),task,request,save:links=>act({type:'task.prs.save',links}),act,readOnly:previewReadOnly,busy,openExecution:()=>openRun(task),
            startError:startError?.id===task.id?startError.message:task.run?.startError||'',
            selftest:h(SelftestPanel,{task,project,identity:data.feishu,request,readOnly:previewReadOnly,
              deployAI:async (mode,redeploy)=>{if(await openRun(task))await act({type:'selftest.request',mode,redeploy})},
              retryAI:async()=>{if(await act({type:'selftest.retry'}))await act({type:'selftest.request'})},
              openExecution:()=>openRun(task),
              saveSettings:action}),
            startControl:!task.checkpoint&&task.stage!=='已完成'&&!['submitted','dispatching'].includes(task.run?.state)&&
              (task.run?.mode==='design'?button('返回设计并提交',()=>setSelectedStep(currentStep===0?null:0),true):button(task.run?.state==='prepared'?'开始开发':'直接开发',()=>startTask(task),true,{disabled:busy||previewReadOnly,title:previewReadOnly?'请在 DSH 中启动开发':undefined})),
            configureModel:()=>startTask(task,'configure'),
            restart:!previewReadOnly&&!task.checkpoint&&task.stage!=='已完成'&&task.run?.sessionId&&
              (task.run.watch?['attention','stopped'].includes(task.run.watch.phase):task.run.state==='submitted')
              ? async()=>{if(await act({type:'task.restart'})){setChat(false);setModelSession(null);setNotice('可从任务列表重新开始开发')}} : null}),
        h('div',{className:'task-resources',key:'resources-'+task.id},
          !previewReadOnly&&h('details',null,h('summary',null,'任务管理'),
            h('label',null,'任务状态',h('select',{value:task.stage,disabled:busy||!!task.checkpoint,onChange:e=>act({type:'task.stage',stage:e.target.value})},stages.map(x=>h('option',{key:x},x)))),
            task.environment&&task.stage==='已完成'&&button('清理已合入的开发环境',()=>act({type:'environment.clean'}))),
          task.images?.length>0&&h('details',null,h('summary',null,'飞书附件'),
            h(TaskImages,{key:task.id,task,request,disabled:busy||previewReadOnly,send:showChat?()=>act({type:'task.images.send',sessionId:chat}):null})),
          h('details',null,h('summary',null,'测试用例'),h(TestCases,{key:task.id,task,save:markdown=>act({type:'task.tests.save',markdown}),readOnly:previewReadOnly,busy})),
          h('details',null,h('summary',null,'协作与操作记录'),h('section',{className:'card'},h('div',{className:'row between'},h('h2',null,'任务 Sessions'),task.run?.sessionId&&button('打开执行会话',()=>openRun(task),true),button('关联已有 Session',()=>setForm({kind:'session'}))),(task.sessions||[]).map(x=>h('pre',{key:x.id},x.phase+' · '+x.id)),h('p',{className:'muted'},'直接开始会自动关联任务开发会话；执行进度、结果和人工确认在原生会话中查看。')),h('section',{className:'card',style:{marginTop:16}},h('div',{className:'row between'},h('h2',null,'确认与恢复'),button('添加人工确认点',()=>setForm({kind:'checkpoint'}))),h('p',{className:'muted'},'保存确认事项和恢复步骤，其他任务可继续处理。'),(task.decisions||[]).map(d=>h('pre',{key:d.id},d.question+'\n结论：'+d.answer+'\n下一步：'+d.resume))),h('h3',{style:{marginTop:24}},'操作记录'),[...(task.history||[])].reverse().map((x,i)=>h('div',{className:'timeline',key:i},x.text,h('p',{className:'muted'},new Date(x.at).toLocaleString()))))))
      const detailWorkspace=task&&h('div',{className:'task-workspace'+(showChat?' with-chat':'')},
        h('div',{className:'task-document'},taskView),
        showChat&&h(ConversationPane,{
          key:chat,conversation,
          adoptDocument:task.sessions?.some(s=>s.id===chat&&s.phase==='设计'&&s.cwd===task.environment?.path)
            ? async()=>{
              if(draft!==template&&draft!==(task.design||'')){setNotice('请先保存设计稿的手动编辑');return}
              await act({type:'design.finalize',sessionId:chat})
            }:undefined,
          adopting:['requested','dispatching'].includes(task.designAdoption?.state),
          disabled:busy||previewReadOnly,
          showComposer:modelSession?.id===chat?modelSession:null,
          waiting:task.run?.sessionId===chat&&task.run?.watch?.phase==='waiting',
          title:task.run?.sessionId===chat||task.sessions?.some(s=>s.id===chat&&s.phase==='开发')?'开发会话':'设计讨论',
          close:()=>setChat(false),
        }))

      const projectView=project&&h(React.Fragment,null,h('div',{className:'row muted'},button('我的任务',()=>go()),'/',button(project.name,()=>go(project.id)),scope.version&&'/ '+scope.version),h('div',{className:'hero',style:{marginTop:22}},h('div',{className:'row between'},h('h1',null,scope.version||project.name),h('div',{className:'row'},button('项目设置',()=>{setProjectTab('项目设置');setScope({...scope,version:undefined})}),button('添加任务',()=>setForm({kind:'task'}),true))),h('p',{className:'muted'},scope.version?project.versions?.find(v=>v.name===scope.version)?.description||'版本任务与设计进度':project.description||'按版本推进个人研发任务'),!scope.version&&h('p',{className:'path muted'},project.repo)),stats(tasksFor(project).filter(t=>!scope.version||versionsOf(t).includes(scope.version))),
        scope.version?table(tasksFor(project).filter(t=>versionsOf(t).includes(scope.version))):h(React.Fragment,null,tabs(['版本','全部任务','项目设置'],projectTab,setProjectTab),projectTab==='项目设置'?h(React.Fragment,null,connections(project),h(SelftestSettings,{project,identity:data.feishu,save:action,readOnly:previewReadOnly})):projectTab==='全部任务'?table(tasksFor(project)):h(React.Fragment,null,h('div',{className:'row between'},h('span',{className:'muted'},visibleVersionsFor(project).length+' 个版本 · 多版本任务在各版本展示，项目总数去重'),button('新建版本',()=>setForm({kind:'version'}))),h('div',{className:'cards'},visibleVersionsFor(project).map(v=>{const ts=tasksFor(project).filter(t=>versionsOf(t).includes(v)),meta=project.versions?.find(x=>x.name===v);return button(h(React.Fragment,null,h('div',{className:'row between'},h('span',{className:'badge'},'版本'),h('span',{className:'muted'},'查看 →')),h('h3',{style:{marginTop:14}},v),meta?.description&&h('p',{className:'muted'},meta.description),progress(ts),h('div',{className:'row between muted'},h('span',null,ts.length+' 项任务'),h('span',null,ts.filter(t=>t.stage==='已完成').length+' 项完成')),meta?.targetDate&&h('p',{className:'muted'},'计划发布 '+meta.targetDate)),()=>go(project.id,v),false,{key:v,className:'card version-card'})})),!visibleVersionsFor(project).length&&h('div',{className:'empty'},versionsFor(project).length?'所有版本均已完成，可关闭「隐藏已完成」查看。':'先创建一个版本，或从项目设置同步飞书任务。'))))
      const overview=h(React.Fragment,null,h('div',{className:'hero'},h('div',{className:'row between'},h('div',null,h('h1',null,scope.page==='inbox'?'需我处理':'我的任务'),h('p',{className:'muted'},scope.page==='inbox'?'需人工介入：集中处理设计决策、权限、错误和版本迁移，确认后继续原任务':'所有项目的任务总览 · 项目 → 版本 → 任务')),button('添加任务',()=>setForm({kind:'task'}),true))),scope.page==='inbox'?table(data.tasks.filter(needsAttention)):h(React.Fragment,null,stats(current),h('div',{className:'cards'},data.projects.map(p=>button(h(React.Fragment,null,h('div',{className:'row between'},h('h2',null,p.name),h('span',{className:'muted'},'进入项目 →')),h('p',{className:'muted'},p.description||`${versionsFor(p).length} 个版本 · ${tasksFor(p).length} 项任务`),progress(tasksFor(p)),h('span',{className:'muted'},`${tasksFor(p).filter(t=>t.stage!=='已完成').length} 项待完成`)),()=>go(p.id),false,{key:p.id,className:'card project-card'}))),h('div',{className:'row between',style:{marginTop:24}},h('h2',null,'按项目与版本查看'),h('input',{className:'search','aria-label':'搜索任务',placeholder:'搜索任务或版本…',value:search,onChange:e=>setSearch(e.target.value)})),data.projects.map(p=>h('section',{key:p.id,style:{marginTop:30}},h('div',{className:'row between'},h('h2',null,p.name),button('查看项目',()=>go(p.id))),grouped(p))),!data.projects.length&&h('div',{className:'empty'},'新建项目，设置本地目录、GitHub 和飞书，开始个人开发流程。')))
      const settings=h(React.Fragment,null,h('div',{className:'hero'},h('h1',null,'设置'),h('p',{className:'muted'},'目录、GitHub 与飞书来源在每个项目的「项目设置」中维护。')),h(FeishuSettings,{request,saved:data.feishu,previewReadOnly}),h('section',{className:'card',style:{marginTop:16}},h('h2',null,'人工介入通知'),h('p',{className:'muted'},'应用机器人通过 lark-cli 通知当前授权用户：'+(data.feishu?.name||'请先授权飞书')+'。仅提醒新出现的事项，不补发已有待办。'),h('p',{className:'muted'},'消息包含项目、任务、版本、待确认事项；请回到 DSH「需我处理」中的原会话回复。'),h('label',null,h('input',{type:'checkbox','aria-label':'飞书通知自己',checked:!!data.notifications?.enabled,disabled:busy||previewReadOnly,onChange:e=>action({type:'notifications.settings',enabled:e.target.checked}),style:{width:'auto',display:'inline-block'}}),' 开启飞书通知自己'),h('p',{className:'muted'},'发送身份为当前应用机器人。应用需启用机器人、具备 im:message:send_as_bot 权限，并允许当前用户使用。'),data.notifications?.lastError&&h('p',{role:'alert'},data.notifications.lastError)))
      const refreshing=refreshResult.phase==='loading'
      const refreshLabel={loading:'刷新中…',done:'已刷新',partial:'部分失败',error:'刷新失败'}[refreshResult.phase]
      const refreshIcon=h('svg',{width:16,height:16,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},
        h('path',{d:'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8'}),h('path',{d:'M21 3v5h-5'}),
        h('path',{d:'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16'}),h('path',{d:'M8 16H3v5'}))
      const toolbar=h('header',{className:'toolbar','data-dsh-workbench-toolbar':''},
        h('strong',null,'个人研发工作台'),
        h('div',{className:'toolbar-actions'},
          h('div',{className:'toolbar-filters',role:'group','aria-label':'任务排序与筛选'},
            h('select',{'aria-label':'任务排序',value:taskSort,onChange:e=>setTaskSort(e.target.value)},
              h('option',{value:'status'},'待开始优先'),h('option',{value:'updated'},'最近更新')),
            button(h(React.Fragment,null,h('span',{className:'toolbar-check','aria-hidden':true},hideCompleted?'✓':''),'隐藏已完成'),
              toggleCompleted,false,{'aria-pressed':hideCompleted,title:'同时隐藏已完成的任务和版本'})),
          h('div',{className:'toolbar-commands'},
            h('div',{className:'toolbar-refresh'},
              button(refreshIcon,()=>refresh(),false,{
                'aria-label':'刷新','aria-busy':refreshing,'aria-disabled':refreshing,
                title:refreshResult.message||'刷新工作台数据',
              }),
              h('span',{className:'toolbar-refresh-status',role:'status','data-phase':refreshResult.phase,title:refreshResult.message},refreshLabel)),
            button('新建项目',()=>openProject(),true))))
      return h('div',{className:'pw'},h('style',null,css),toolbar,h('div',{className:'layout'},h('nav',{'aria-label':'工作台导航'},[['tasks','我的任务'],['inbox','需我处理'],['settings','设置']].map(([page,label])=>button(label,()=>{setScope({page});setSelected('');setChat(false)},false,{key:page,className:scope.page===page&&!scope.projectId?'active':''})),h('div',{className:'nav-label'},'项目与版本'),data.projects.map(p=>h('details',{className:'tree',key:p.id,open:scope.projectId===p.id},h('summary',null,button(p.name,e=>{e.preventDefault();e.stopPropagation();go(p.id)},false,{title:p.name,className:scope.projectId===p.id&&!scope.version?'active':''})),visibleVersionsFor(p).map(v=>button(v,()=>go(p.id,v),false,{key:v,title:v,className:'version-link '+(scope.projectId===p.id&&scope.version===v?'active':'')}))))),h('main',{ref:mainRef,className:selected?'detail-main':''},h('div',{className:'content'},selected?detailWorkspace:scope.page==='settings'?settings:scope.projectId?projectView:overview))),h('footer',{className:'notice row'},h('span',{'aria-label':'工作台版本'},'工作台 v'+workbenchVersion),notice&&h('span',{role:'status'},notice)),formView)
    }
    function apply(ctx) {
      // Session ownership is resolved from the calling plugin's Cordis context.
      function WorkbenchPanel(props) {
        const service = {
          ...props.service,
          ...(typeof ctx.desktopWorkbenches.ensureSession === 'function'
            ? { ensureSession: options => ctx.desktopWorkbenches.ensureSession(options) } : {}),
          ...(typeof ctx.uiWorkspace?.pickDirectory === 'function'
            ? { pickDirectory: () => ctx.uiWorkspace.pickDirectory() } : {}),
        }
        // The Desktop frame subscribes to its session list and re-renders this panel on selection.
        const readSession=props.service?.currentSession
        const activeSession=typeof readSession==='function'
          ? (props.active===false ? null : readSession.call(props.service) || null)
          : undefined
        return h(App, {...props, service, activeSession})
      }
      ctx.effect(() => ctx.desktopWorkbenches.register({
        id:'rd-ai-workbench',
        title:'个人研发工作台', description:'项目、版本与设计驱动的个人研发流程',
        customFrame:true, headerLayout:'compact',
      }, WorkbenchPanel))
    }
    return {apply,inject:['desktopWorkbenches','uiWorkspace']}
  }
})
