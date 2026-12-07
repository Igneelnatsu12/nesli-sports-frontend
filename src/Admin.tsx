import React, { useEffect, useState } from 'react'
import { supabase } from './supabase'

type Booking = {
  id: string; booking_group_id: string | null; booking_date: string; court_number: number
  start_time: string; end_time: string; booker_name: string; phone_number: string | null
  receipt_path: string | null; amount_due: number; amount_paid: number; status: string
  payment_method: string; admin_notes: string | null; verified_by: string | null
  verified_at: string | null; created_at: string
}
const BUCKET='payment-receipts', DEFAULT_COURTS=2
let cachedAdminEmailMap:Record<string,string>|null=null
let adminEmailMapRequest:Promise<Record<string,string>>|null=null
const loadAdminEmailMap=async()=>{
  if(cachedAdminEmailMap)return cachedAdminEmailMap
  if(!adminEmailMapRequest){
    adminEmailMapRequest=(async()=>{
      const {data,error}=await supabase.from('admin_users').select('*')
      if(error){console.warn('Admin email lookup unavailable',error.message);return {}}
      const map:Record<string,string>={}
      for(const row of (data||[]) as Record<string,any>[]){
        const id=row.user_id||row.auth_user_id||row.auth_uid||row.id
        if(typeof id==='string'&&typeof row.email==='string'&&/^[0-9a-f]{8}-/i.test(id))map[id]=row.email
      }
      cachedAdminEmailMap=map
      return map
    })().catch(error=>{console.warn('Admin email lookup failed',error);return {}}).finally(()=>{adminEmailMapRequest=null})
  }
  return adminEmailMapRequest
}
const isoLocal=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
const fmtDate=(d:string)=>new Date(`${d}T12:00:00`).toLocaleDateString('en-PH',{weekday:'long',year:'numeric',month:'long',day:'numeric'})
const fmtTime=(s:string)=>{const [h,m]=s.slice(0,5).split(':').map(Number);const hour=h%12||12;return `${hour}${m?`:${String(m).padStart(2,'0')}`:''}${h>=12?'PM':'AM'}`}
const range=(a:string,b:string)=>`${fmtTime(a)}–${fmtTime(b)}`
const groupKey=(b:Booking)=>b.booking_group_id||b.id
const grouped=(rows:Booking[])=>{const map=new Map<string,Booking[]>();rows.forEach(b=>{const k=groupKey(b);map.set(k,[...(map.get(k)||[]),b])});return [...map.entries()].map(([key,items])=>({key,items:items.sort((a,b)=>a.court_number-b.court_number||a.start_time.localeCompare(b.start_time))}))}
const groupSummary=(items:Booking[])=>{const byCourt=new Map<number,Booking[]>();items.forEach(b=>byCourt.set(b.court_number,[...(byCourt.get(b.court_number)||[]),b]));return [...byCourt.entries()].map(([court,rows])=>{rows.sort((a,b)=>a.start_time.localeCompare(b.start_time));let start=rows[0].start_time,end=rows[0].end_time;const ranges:string[]=[];for(let i=1;i<rows.length;i++){if(rows[i].start_time===end)end=rows[i].end_time;else{ranges.push(range(start,end));start=rows[i].start_time;end=rows[i].end_time}}ranges.push(range(start,end));return `Court ${court}: ${ranges.join(', ')}`}).join(' · ')}
const pastCutoff=(date:string,start:string)=>{const now=new Date(),d=new Date(`${date}T${start.slice(0,5)}:00`);d.setMinutes(30);return date<isoLocal(now)||(date===isoLocal(now)&&now>=d)}
const slots=Array.from({length:18},(_,i)=>{const h=5+i;return {start:`${String(h).padStart(2,'0')}:00`,end:`${String(h+1).padStart(2,'0')}:00`}})

export default function AdminPortal({onClose=()=>{}}:{onClose?:()=>void}){
 const [session,setSession]=useState<any>(null),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[authorized,setAuthorized]=useState(false)
 const [showLoginPasswordChange,setShowLoginPasswordChange]=useState(false),[currentPassword,setCurrentPassword]=useState('')
 const [loading,setLoading]=useState(false),[error,setError]=useState(''),[tab,setTab]=useState<'pending'|'courtview'|'history'>('pending')
 const [newPassword,setNewPassword]=useState(''),[confirmPassword,setConfirmPassword]=useState(''),[passwordUpdating,setPasswordUpdating]=useState(false),[passwordMessage,setPasswordMessage]=useState('')
 const [bookings,setBookings]=useState<Booking[]>([]),[date,setDate]=useState(isoLocal(new Date()))
 const courtCount=DEFAULT_COURTS
 const [receiptUrls,setReceiptUrls]=useState<Record<string,string>>({}),[activeReceipt,setActiveReceipt]=useState<string|null>(null),[activeReceiptIsImage,setActiveReceiptIsImage]=useState(false),[paidTotals,setPaidTotals]=useState<Record<string,string>>({}),[notes,setNotes]=useState<Record<string,string>>({}),[bookingSources,setBookingSources]=useState<Record<string,'WEBSITE'|'ADMIN'|'REBOOKED'>>({}),[auditInfo,setAuditInfo]=useState<Record<string,{created?:string,confirmed?:string,rebooked?:string,cancelled?:string,rejected?:string}>>({})
 const [showAdminBooking,setShowAdminBooking]=useState(false),[adminName,setAdminName]=useState(''),[adminDate,setAdminDate]=useState(isoLocal(new Date())),[adminSelectedSlots,setAdminSelectedSlots]=useState<string[]>([])
 const [rebookGroup,setRebookGroup]=useState<Booking[]|null>(null),[selectedRebookIds,setSelectedRebookIds]=useState<string[]>([]),[rebookDate,setRebookDate]=useState(''),[rebookCourt,setRebookCourt]=useState('1'),[rebookSlots,setRebookSlots]=useState<string[]>([]),[copiedPhone,setCopiedPhone]=useState('')
 useEffect(()=>{supabase.auth.getSession().then(({data})=>setSession(data.session))},[])
 useEffect(()=>{if(session?.user?.email)checkAdmin(session.user.email)},[session])
 useEffect(()=>{if(authorized)loadBookings()},[authorized])
 const checkAdmin=async(userEmail:string)=>{const {data,error}=await supabase.from('admin_users').select('email').eq('email',userEmail).maybeSingle();if(error){setError(error.message);setAuthorized(false);return}setAuthorized(!!data);if(!data)setError('This account is not listed in admin_users.')}
  const loadBookings=async()=>{
    setLoading(true);setError('')
    try{
      const {data,error}=await supabase.from('bookings').select('*').order('booking_date',{ascending:false}).order('start_time',{ascending:true})
      if(error)throw error
      const rows=(data||[]) as Booking[]
      setBookings(rows)
      const ids=rows.map(b=>b.id)
      const [logResult,adminEmailMap]=await Promise.all([
        ids.length
          ?supabase.from('booking_status_logs').select('booking_id,previous_status,new_status,changed_by,notes,created_at').in('booking_id',ids).order('created_at',{ascending:true})
          :Promise.resolve({data:[],error:null} as any),
        loadAdminEmailMap()
      ])
      if(logResult.error)console.warn('Could not load booking audit history',logResult.error.message)
      const emailsById={...adminEmailMap}
      if(session?.user?.id&&session?.user?.email)emailsById[session.user.id]=session.user.email
      const actor=(id:string|null|undefined)=>id?(emailsById[id]||`Admin ID: ${id.slice(0,8)}…`):undefined
      const logRows=(logResult.data||[]) as {booking_id:string,previous_status:string|null,new_status:string,changed_by:string|null,notes:string|null,created_at:string}[]
      const logsByBooking=new Map<string,typeof logRows>()
      for(const log of logRows){const bucket=logsByBooking.get(log.booking_id)||[];bucket.push(log);logsByBooking.set(log.booking_id,bucket)}
      const sourceMap:Record<string,'WEBSITE'|'ADMIN'|'REBOOKED'>={}
      const auditMap:Record<string,{created?:string,confirmed?:string,rebooked?:string,cancelled?:string,rejected?:string}>={}
      const groups=grouped(rows)
      for(const g of groups){
        const groupLogs=g.items.flatMap(b=>logsByBooking.get(b.id)||[]).sort((a,b)=>a.created_at.localeCompare(b.created_at))
        const rebooks=groupLogs.filter(l=>/REBOOKED/i.test(l.notes||''))
        const createdByAdmin=g.items.some(b=>/created by admin/i.test(b.admin_notes||'')||(b.payment_method==='pay_at_venue'&&!b.receipt_path&&!b.phone_number&&!!b.verified_by))
        sourceMap[g.key]=rebooks.length?'REBOOKED':createdByAdmin?'ADMIN':'WEBSITE'
        const last=(arr:typeof groupLogs)=>arr.length?arr[arr.length-1]:undefined
        const confirmedLog=last(groupLogs.filter(l=>l.new_status==='confirmed'&&l.previous_status!=='confirmed'))
        const cancelledLog=last(groupLogs.filter(l=>l.new_status==='cancelled'&&l.previous_status!=='cancelled'))
        const rejectedLog=last(groupLogs.filter(l=>l.new_status==='rejected'&&l.previous_status!=='rejected'))
        auditMap[g.key]={
          created:createdByAdmin?actor(g.items.find(b=>b.verified_by)?.verified_by):undefined,
          confirmed:actor(confirmedLog?.changed_by)||(createdByAdmin?actor(g.items.find(b=>b.verified_by)?.verified_by):undefined),
          rebooked:actor(last(rebooks)?.changed_by),
          cancelled:actor(cancelledLog?.changed_by),
          rejected:actor(rejectedLog?.changed_by)
        }
      }
      const totals:Record<string,string>={},notesMap:Record<string,string>={}
      for(const g of groups){totals[g.key]=String(g.items.reduce((sum,b)=>sum+Number(b.amount_paid||0),0));notesMap[g.key]=g.items[0].admin_notes||''}
      // Receipt URLs are generated only when an admin opens a receipt.
      // This keeps page loading independent of Storage latency and booking count.
      setBookingSources(sourceMap);setAuditInfo(auditMap);setPaidTotals(totals);setNotes(notesMap)
    }catch(e:any){setError(e?.message||'Unable to load reservations.')}finally{setLoading(false)}
  }
 const login=async(e:React.FormEvent)=>{e.preventDefault();setLoading(true);setError('');const {data,error}=await supabase.auth.signInWithPassword({email,password});if(error){setError(error.message);setLoading(false);return}setSession(data.session);setLoading(false)}
 const changePasswordFromLogin=async(e:React.FormEvent)=>{e.preventDefault();setPasswordMessage('');if(!email.trim()){setPasswordMessage('Enter your admin email first.');return}if(currentPassword.length<1){setPasswordMessage('Enter your current password.');return}if(newPassword.length<6){setPasswordMessage('New password must be at least 6 characters.');return}if(newPassword!==confirmPassword){setPasswordMessage('New passwords do not match.');return}setPasswordUpdating(true);const {error:signInError}=await supabase.auth.signInWithPassword({email:email.trim(),password:currentPassword});if(signInError){setPasswordMessage('Current password is incorrect.');setPasswordUpdating(false);return}const {data:admin,error:adminError}=await supabase.from('admin_users').select('email').eq('email',email.trim()).maybeSingle();if(adminError||!admin){await supabase.auth.signOut();setPasswordMessage('This account is not authorized as an admin.');setPasswordUpdating(false);return}const {error:updateError}=await supabase.auth.updateUser({password:newPassword});if(updateError){setPasswordMessage(updateError.message);setPasswordUpdating(false);return}await supabase.auth.signOut();setSession(null);setAuthorized(false);setPassword('');setCurrentPassword('');setNewPassword('');setConfirmPassword('');setPasswordMessage('Password updated successfully. Please sign in with your new password.');setPasswordUpdating(false)}
 const logout=async()=>{await supabase.auth.signOut();setSession(null);setAuthorized(false);setBookings([])}
 const copyPhone=async(phone:string|null)=>{if(!phone)return;try{await navigator.clipboard.writeText(phone);setCopiedPhone(phone);window.setTimeout(()=>setCopiedPhone(''),1800)}catch{setError('Could not copy phone number. Please copy it manually.')}}
 const viewGroupReceipt=async(groupKeyValue:string)=>{const group=grouped(bookings).find(g=>g.key===groupKeyValue);const path=group?.items.find(b=>b.receipt_path)?.receipt_path;if(!path){setError('No payment receipt is attached to this reservation.');return}const isImage=/\.(png|jpe?g|webp|gif|bmp|avif)(\?|$)/i.test(path);setActiveReceiptIsImage(isImage);const cached=receiptUrls[groupKeyValue];if(cached){setActiveReceipt(cached);return}try{const {data,error}=await supabase.storage.from(BUCKET).createSignedUrl(path,3600);if(error||!data?.signedUrl)throw error||new Error('Could not create a receipt preview.');setReceiptUrls(prev=>({...prev,[groupKeyValue]:data.signedUrl}));setActiveReceipt(data.signedUrl)}catch(e:any){setError(e?.message||'Unable to preview payment receipt.')}}

 const updateGroupStatus=async(items:Booking[],status:'confirmed'|'rejected'|'cancelled',note:string)=>{for(const b of items){const {error}=await supabase.from('bookings').update({status,verified_by:session.user.id,verified_at:new Date().toISOString(),admin_notes:note||b.admin_notes}).eq('id',b.id);if(error)throw error;const {error:logError}=await supabase.from('booking_status_logs').insert({booking_id:b.id,previous_status:b.status,new_status:status,changed_by:session.user.id,notes:note||null});if(logError)console.warn('Status log insert failed',logError)}}
 const confirmGroup=async(items:Booking[])=>{try{const key=groupKey(items[0]),total=Number(paidTotals[key]??items.reduce((s,b)=>s+Number(b.amount_paid||0),0));if(!Number.isFinite(total)||total<0)throw new Error('Enter a valid total amount paid.');const due=items.reduce((s,b)=>s+Number(b.amount_due||0),0);let remaining=total;for(let i=0;i<items.length;i++){const b=items[i],share=i===items.length-1?remaining:(due?total*Number(b.amount_due||0)/due:total/items.length);remaining-=share;const old=Number(b.amount_paid||0);const {error}=await supabase.from('bookings').update({amount_paid:share,admin_notes:notes[key]||null}).eq('id',b.id);if(error)throw error;if(share!==old){const {error:logError}=await supabase.from('payment_adjustment_logs').insert({booking_id:b.id,previous_amount:old,new_amount:share,adjusted_by:session.user.id,reason:notes[key]||'Adjusted during verification'});if(logError)console.warn(logError)}}await updateGroupStatus(items,'confirmed',notes[key]||'Confirmed by admin');await loadBookings()}catch(e:any){setError(e.message||'Could not confirm reservation')}}
 const rejectGroup=async(items:Booking[])=>{try{await updateGroupStatus(items,'rejected',notes[groupKey(items[0])]||'Receipt rejected');await loadBookings()}catch(e:any){setError(e.message||'Could not reject reservation')}}
 const cancelGroup=async(items:Booking[])=>{if(!confirm('Cancel this entire reservation?'))return;try{await updateGroupStatus(items,'cancelled','Cancelled by admin');await loadBookings()}catch(e:any){setError(e.message||'Could not cancel reservation')}}
 const pendingGroups=grouped(bookings.filter(b=>b.status==='pending')),historyGroups=grouped(bookings.filter(b=>['confirmed','rejected','cancelled'].includes(b.status))),dateGroups=historyGroups.filter(g=>g.items.some(b=>b.booking_date===date)),courts=Array.from({length:courtCount},(_,i)=>i+1)
 const shiftDate=(delta:number)=>{const d=new Date(`${date}T12:00:00`);d.setDate(d.getDate()+delta);setDate(isoLocal(d))}
 const btn=(active=false,extra:React.CSSProperties={})=>({padding:'10px 14px',borderRadius:9,border:'1px solid #cbd5e1',background:active?'#112b50':'white',color:active?'white':'#112b50',fontWeight:700,cursor:'pointer',...extra})
 const input:React.CSSProperties={padding:10,border:'1px solid #cbd5e1',borderRadius:8,width:'100%',boxSizing:'border-box'}
 const shell:React.CSSProperties={minHeight:'100vh',background:'linear-gradient(135deg,#eef4fb,#f8fafc)',color:'#10284b',padding:'28px 16px'}
 const card:React.CSSProperties={background:'white',border:'1px solid #dbe4ef',borderRadius:14,padding:18,boxShadow:'0 3px 12px rgba(15,40,75,.04)'}
 if(!session||!authorized)return <main style={{...shell,display:'grid',placeItems:'center'}}><div style={{...card,width:'min(440px,100%)'}}><small style={{color:'#2563eb',fontWeight:800,letterSpacing:1}}>NESLI SPORTS</small><h1 style={{margin:'8px 0'}}>Admin Login</h1><p style={{color:'#64748b'}}>Sign in with your authorized admin account.</p><form onSubmit={login} style={{display:'grid',gap:12}}><input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="Admin email" required style={input}/><input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password" required style={input}/><button disabled={loading} style={btn(true,{background:'#ffca1a',color:'#10284b',border:0})}>{loading?'Signing in…':'Sign in'}</button></form>{error&&<p style={{color:'#b91c1c'}}>{error}</p>}{session&&!authorized&&<button onClick={logout} style={btn()}>Sign out</button>}<div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,flexWrap:'wrap',marginTop:12}}><button onClick={onClose} style={btn(false,{marginTop:0})}>← Back to Website</button><button onClick={()=>{setPasswordMessage('');setCurrentPassword('');setNewPassword('');setConfirmPassword('');setShowLoginPasswordChange(true)}} style={{border:0,background:'transparent',color:'#2563eb',fontWeight:700,cursor:'pointer',padding:8}}>Change Password</button></div>{showLoginPasswordChange&&<div style={{position:'fixed',inset:0,background:'rgba(15,23,42,.55)',display:'grid',placeItems:'center',padding:16,zIndex:9999}}><div style={{...card,width:'min(440px,100%)',boxShadow:'0 20px 60px rgba(0,0,0,.2)'}}><h2 style={{marginTop:0}}>Change Admin Password</h2><p style={{color:'#64748b',marginTop:0,fontSize:14}}>Verify your current password to update it.</p><form onSubmit={changePasswordFromLogin} style={{display:'grid',gap:10}}><input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="Admin email" required style={input}/><input type="password" value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} placeholder="Current password" required style={input}/><input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="New password (min. 6 characters)" required style={input}/><input type="password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Confirm new password" required style={input}/>{passwordMessage&&<p style={{color:passwordMessage.includes('successfully')?'#15803d':'#b91c1c',margin:0}}>{passwordMessage}</p>}<div style={{display:'flex',gap:8,justifyContent:'flex-end'}}><button type="button" onClick={()=>setShowLoginPasswordChange(false)} style={btn(false)}>Cancel</button><button type="submit" disabled={passwordUpdating} style={btn(true,{background:'#ffca1a',color:'#10284b',border:0})}>{passwordUpdating?'Updating…':'Update Password'}</button></div></form></div></div>}</div></main>
 return <main className="admin-shell" style={shell}><style>{`
    .admin-shell{padding:16px 10px!important}
    .admin-portal-card{padding:18px!important}
    .admin-header{align-items:flex-start!important}
    .admin-actions{display:flex;gap:8px;flex-wrap:wrap}
    .admin-nav{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0!important}
    .admin-nav button{min-height:42px}
    .admin-controls{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px!important}
    @media(max-width:600px){
      .admin-portal-card{padding:14px!important;border-radius:12px!important}
      .admin-header{display:flex!important;flex-direction:column!important;gap:12px!important}
      .admin-header h1{font-size:28px!important;line-height:1.15!important;margin:4px 0!important}
      .admin-header small{font-size:12px!important;overflow-wrap:anywhere}
      .admin-actions{display:grid!important;grid-template-columns:1fr 1fr!important;width:100%!important}
      .admin-actions button{padding:9px 10px!important;font-size:14px!important;min-height:40px!important}
      .admin-actions button:last-child{grid-column:1/-1}
      .admin-nav{display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important;gap:5px!important;margin:12px 0!important}
      .admin-nav button{padding:7px 3px!important;font-size:11px!important;min-height:38px!important;line-height:1.15!important;white-space:normal!important}
      .admin-nav button:last-child{grid-column:auto!important;margin-left:0!important}
      .admin-controls{display:grid!important;grid-template-columns:1fr!important;gap:8px!important}
      .admin-controls label{display:flex!important;justify-content:space-between!important;align-items:center!important;gap:8px!important;font-size:14px!important}
      .admin-controls select{max-width:100px!important}
      .reservation-history-card{padding:10px!important}
      .history-payment-grid{grid-template-columns:repeat(2,minmax(0,1fr))!important}
      .history-payment-grid>div:last-child{grid-column:1/-1}
      .history-card-actions{width:100%!important;display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important}
      .history-card-actions button{min-height:36px!important}
      .admin-date-controls{display:flex!important;gap:6px!important;justify-content:flex-start!important;margin-left:0!important;flex-wrap:wrap!important}
      .admin-date-controls input{width:auto!important;max-width:150px!important}
    }
  `}</style><div className="admin-portal-card" style={{maxWidth:1200,margin:'0 auto',...card,padding:24}}>
  <header className="admin-header" style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:14,flexWrap:'wrap'}}><div><small style={{color:'#2563eb',fontWeight:800,letterSpacing:1}}>NESLI SPORTS</small><h1 style={{margin:'4px 0'}}>Admin Portal</h1><small>{session.user.email}</small></div><div className="admin-actions" style={{display:'flex',gap:8,flexWrap:'wrap'}}><button style={btn()} onClick={loadBookings}>↻ Refresh</button><button style={btn(false,{color:'#dc2626'})} onClick={logout}>↪ Sign out</button><button style={btn(true)} onClick={onClose}>⌂ Back to Website</button></div></header>
  {error&&<p style={{background:'#fee2e2',color:'#991b1b',padding:12,borderRadius:8}}>{error}</p>}
  <nav className="admin-nav" style={{display:'flex',gap:8,flexWrap:'wrap',margin:'20px 0'}}>{(['pending','courtview','history'] as const).map(t=><button key={t} style={btn(tab===t)} onClick={()=>setTab(t)}>{t==='pending'?`Pending (${pendingGroups.length})`:t==='courtview'?'Court View':'Reservations'}</button>)}<button style={btn(false)} onClick={()=>setShowAdminBooking(true)}>Admin Booking</button></nav>
  <section className="admin-controls" style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',marginBottom:16}}>{(tab==='courtview'||tab==='history')&&<div style={{display:'flex',gap:6,alignItems:'center',flexWrap:'wrap',marginLeft:'auto'}} className="admin-date-controls"><button style={btn()} onClick={()=>shiftDate(-1)}>‹</button><input type="date" value={date} onChange={e=>setDate(e.target.value)} style={{...input,width:'auto'}}/><button style={btn()} onClick={()=>shiftDate(1)}>›</button><button style={btn()} onClick={()=>setDate(isoLocal(new Date()))}>Today</button></div>}</section>
  {loading&&<p>Loading reservations…</p>}
  {tab==='pending'&&<div style={{display:'grid',gap:9}}>{pendingGroups.length===0&&<p>No pending reservations.</p>}{pendingGroups.map(g=>{
    const first=g.items[0],totalDue=g.items.reduce((sum,b)=>sum+Number(b.amount_due||0),0),totalPaid=g.items.reduce((sum,b)=>sum+Number(b.amount_paid||0),0),path=g.items.find(b=>b.receipt_path)?.receipt_path,source=bookingSources[g.key]||(/created by admin/i.test(first.admin_notes||'')?'ADMIN':'WEBSITE')
    return <article key={g.key} className="reservation-history-card" style={{background:'#fff',border:'1px solid #dbe4ef',borderLeft:'4px solid #d97706',borderRadius:11,padding:11,boxShadow:'0 2px 7px rgba(15,40,75,.04)'}}>
      <div style={{display:'flex',justifyContent:'space-between',gap:9,alignItems:'flex-start',flexWrap:'wrap'}}>
        <div style={{minWidth:0,flex:1}}>
          <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap',marginBottom:5}}>
            <h3 style={{margin:0,fontSize:15,lineHeight:1.2,color:'#10284b'}}>{first.booker_name}</h3>
            <span style={{padding:'3px 7px',borderRadius:999,background:'#fef3c7',color:'#b45309',fontSize:10,fontWeight:800}}>PENDING</span>
            <span style={{padding:'3px 7px',borderRadius:999,background:source==='ADMIN'?'#f1f5f9':source==='REBOOKED'?'#fff7ed':'#eff6ff',color:source==='ADMIN'?'#475569':source==='REBOOKED'?'#c2410c':'#1d4ed8',fontSize:10,fontWeight:800}}>{source}</span>
          </div>
          <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:5}}>
            <span style={{background:'#f1f5f9',borderRadius:5,padding:'3px 6px',fontSize:10,color:'#334155'}}>Ref <strong>{(first.booking_group_id||first.id).slice(0,8).toUpperCase()}</strong></span>
            <span style={{background:'#f1f5f9',borderRadius:5,padding:'3px 6px',fontSize:10,color:'#334155'}}>{first.phone_number?<button type="button" onClick={()=>copyPhone(first.phone_number)} title="Click to copy phone number" style={{border:0,background:'transparent',padding:0,color:'#2563eb',fontWeight:700,cursor:'pointer'}}>{first.phone_number}{copiedPhone===first.phone_number?' · Copied':''}</button>:'No contact'}</span>
          </div>
          <div style={{fontSize:11,color:'#64748b',marginBottom:3}}>{fmtDate(first.booking_date)}</div>
          <div style={{fontSize:12,fontWeight:650,color:'#10284b',lineHeight:1.35}}>{groupSummary(g.items)}</div>
        </div>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(125px,1fr))',gap:7,marginTop:9}}>
        <div style={{background:'#f8fafc',borderRadius:7,padding:'7px 9px'}}><small style={{fontSize:10,color:'#64748b'}}>Amount Due</small><div style={{fontSize:14,fontWeight:800,color:'#10284b'}}>₱{totalDue.toLocaleString()}</div></div>
        <label style={{background:'#f8fafc',borderRadius:7,padding:'6px 9px',fontSize:10,color:'#64748b'}}>Total Paid<input aria-label="Total amount paid" type="number" min="0" step="0.01" value={paidTotals[g.key]??totalPaid} onChange={e=>setPaidTotals(p=>({...p,[g.key]:e.target.value}))} style={{...input,width:'100%',padding:'5px 7px',marginTop:3,fontSize:13,fontWeight:700}}/></label>
      </div>
      <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',marginTop:8}}>
        {path&&<button type="button" onClick={()=>viewGroupReceipt(g.key)} style={{border:0,background:'transparent',padding:0,fontSize:11,fontWeight:700,color:'#2563eb',textDecoration:'underline',cursor:'pointer'}}>View payment receipt</button>}
      </div>
      <div style={{display:'flex',gap:7,flexWrap:'wrap',marginTop:9}}><button style={btn(true,{background:'#059669',padding:'7px 11px',fontSize:12})} onClick={()=>confirmGroup(g.items)}>✓ Confirm</button><button style={btn(false,{color:'#dc2626',padding:'7px 11px',fontSize:12})} onClick={()=>rejectGroup(g.items)}>Reject Receipt</button></div>
    </article>
  })}</div>}
  {tab==='courtview'&&<div style={{overflowX:'auto',background:'white',border:'1px solid #dbe4ef',borderRadius:12}}><table className="admin-court-table" style={{borderCollapse:'collapse',minWidth:0,width:'100%',tableLayout:'fixed'}}><thead><tr><th style={{width:'27%',padding:6,textAlign:'left',background:'#e2e8f0',fontSize:12}}>Time</th>{courts.map(c=><th key={c} style={{width:`${73/Math.max(courtCount,1)}%`,padding:6,background:'#e2e8f0',fontSize:12}}>Court {c}</th>)}</tr></thead><tbody>{slots.map(slot=><tr key={slot.start}><td style={{padding:4,border:'1px solid #e2e8f0',whiteSpace:'nowrap',fontSize:11,fontWeight:600}}>{range(slot.start,slot.end)}</td>{courts.map(c=>{const b=bookings.find(x=>x.booking_date===date&&x.court_number===c&&x.start_time.slice(0,5)===slot.start&&['pending','confirmed'].includes(x.status));const past=pastCutoff(date,slot.start);return <td key={c} style={{padding:3,border:'1px solid #e2e8f0',minWidth:0}}><div style={{borderRadius:5,padding:'5px 2px',textAlign:'center',fontSize:10,lineHeight:1.2,overflowWrap:'anywhere',background:b?(b.status==='confirmed'?'#dbeafe':'#fef3c7'):past?'#e2e8f0':'#dcfce7',color:b?'#10284b':past?'#64748b':'#166534'}}>{b?<><strong>{b.booker_name}</strong><br/><small>{b.status.toUpperCase()}</small></>:past?'Past':'Available'}</div></td>})}</tr>)}</tbody></table></div>}
  {tab==='history'&&<div style={{display:'grid',gap:9}}>{dateGroups.length===0&&<p>No reservations on {fmtDate(date)}.</p>}{dateGroups.map(g=>{
    const first=g.items[0],status=first.status,cancelled=status==='cancelled',rejected=status==='rejected',confirmed=status==='confirmed'
    const statusColor=cancelled?'#dc2626':rejected?'#c2410c':confirmed?'#059669':'#64748b',statusBg=cancelled?'#fee2e2':rejected?'#ffedd5':confirmed?'#dcfce7':'#f1f5f9'
    const due=g.items.reduce((sum,b)=>sum+Number(b.amount_due||0),0),paid=g.items.reduce((sum,b)=>sum+Number(b.amount_paid||0),0)
    const source=bookingSources[g.key]||(/created by admin/i.test(first.admin_notes||'')?'ADMIN':'WEBSITE'),hasReceipt=!!g.items.find(b=>b.receipt_path)
    const fee=source==='ADMIN'||first.payment_method==='pay_at_venue'?0:150
    return <article key={g.key} className="reservation-history-card" style={{background:'#fff',border:'1px solid #dbe4ef',borderLeft:`4px solid ${statusColor}`,borderRadius:11,padding:11,boxShadow:'0 2px 7px rgba(15,40,75,.04)'}}>
      <div style={{display:'flex',justifyContent:'space-between',gap:9,alignItems:'flex-start',flexWrap:'wrap'}}>
        <div style={{minWidth:0,flex:1}}>
          <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap',marginBottom:5}}>
            <h3 style={{margin:0,fontSize:15,lineHeight:1.2,color:'#10284b'}}>{first.booker_name}</h3>
            <span style={{padding:'3px 7px',borderRadius:999,background:statusBg,color:statusColor,fontSize:10,fontWeight:800}}>{status.toUpperCase()}</span>
            <span style={{padding:'3px 7px',borderRadius:999,background:source==='ADMIN'?'#f1f5f9':source==='REBOOKED'?'#fff7ed':'#eff6ff',color:source==='ADMIN'?'#475569':source==='REBOOKED'?'#c2410c':'#1d4ed8',fontSize:10,fontWeight:800}}>{source}</span>
          </div>
          <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:5}}>
            <span style={{background:'#f1f5f9',borderRadius:5,padding:'3px 6px',fontSize:10,color:'#334155'}}>Ref <strong>{(first.booking_group_id||first.id).slice(0,8).toUpperCase()}</strong></span>
            <span style={{background:'#f1f5f9',borderRadius:5,padding:'3px 6px',fontSize:10,color:'#334155'}}>{first.phone_number?<button type="button" onClick={()=>copyPhone(first.phone_number)} style={{border:0,background:'transparent',padding:0,color:'#2563eb',fontWeight:700,cursor:'pointer'}}>{first.phone_number}{copiedPhone===first.phone_number?' · Copied':''}</button>:'No contact'}</span>
          </div>
          <div style={{fontSize:11,color:'#64748b',marginBottom:3}}>{fmtDate(first.booking_date)}</div>
          <div style={{fontSize:12,fontWeight:650,color:'#10284b',lineHeight:1.35}}>{groupSummary(g.items)}</div>
          {(auditInfo[g.key]?.confirmed || (cancelled && auditInfo[g.key]?.cancelled) || (rejected && auditInfo[g.key]?.rejected))&&<div className="history-audit" style={{display:'flex',gap:'3px 12px',flexWrap:'wrap',marginTop:6,fontSize:10,color:'#64748b',overflowWrap:'anywhere'}}>
            {auditInfo[g.key]?.confirmed&&<span><strong>Confirmed by:</strong> <a href={`mailto:${auditInfo[g.key].confirmed}`} style={{color:'#2563eb',textDecoration:'underline'}}>{auditInfo[g.key].confirmed}</a></span>}
            {cancelled&&auditInfo[g.key]?.cancelled&&<span><strong>Cancelled by:</strong> <a href={`mailto:${auditInfo[g.key].cancelled}`} style={{color:'#2563eb',textDecoration:'underline'}}>{auditInfo[g.key].cancelled}</a></span>}
            {rejected&&auditInfo[g.key]?.rejected&&<span><strong>Rejected by:</strong> <a href={`mailto:${auditInfo[g.key].rejected}`} style={{color:'#2563eb',textDecoration:'underline'}}>{auditInfo[g.key].rejected}</a></span>}
          </div>}
        </div>
        <div className="history-card-actions" style={{display:'flex',gap:6,flexWrap:'wrap'}}>
          {hasReceipt&&<button type="button" onClick={()=>viewGroupReceipt(g.key)} aria-label="View total payment receipt" style={btn(false,{padding:'6px 9px',fontSize:11,color:'#1d4ed8',borderColor:'#bfdbfe'})}>View Total Receipt ↗</button>}
          {confirmed&&<button style={btn(false,{padding:'6px 9px',fontSize:11,color:'#b91c1c'})} onClick={()=>cancelGroup(g.items)}>Cancel</button>}
          <button style={btn(false,{padding:'6px 9px',fontSize:11})} onClick={()=>{setRebookGroup(g.items);setSelectedRebookIds(g.items.map(b=>b.id));setRebookDate(first.booking_date);setRebookCourt(String(first.court_number));setRebookSlots([])}}>Rebook</button>
        </div>
      </div>
      <div className="history-payment-grid" style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:6,marginTop:9}}>
        {[['Amount Due',due],['Total Paid',paid],['Reservation Fee',fee]].map(([label,value])=><div key={String(label)} style={{background:'#f8fafc',border:'1px solid #edf1f6',borderRadius:7,padding:'7px 8px',minWidth:0}}><div style={{fontSize:10,color:'#64748b',marginBottom:3}}>{label}</div><strong style={{fontSize:12,color:'#10284b',whiteSpace:'nowrap'}}>₱{Number(value).toLocaleString('en-PH')}</strong></div>)}
      </div>
    </article>
  })}</div>}
 </div>
 {activeReceipt&&<div role="dialog" aria-modal="true" aria-label="Payment receipt" onClick={()=>setActiveReceipt(null)} style={{position:'fixed',inset:0,zIndex:1200,background:'rgba(15,23,42,.72)',display:'grid',placeItems:'center',padding:10}}><div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:14,width:'min(900px,100%)',height:'min(82vh,760px)',maxHeight:'82dvh',display:'flex',flexDirection:'column',overflow:'hidden',boxShadow:'0 20px 60px rgba(0,0,0,.3)'}}><div style={{flex:'0 0 auto',display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,padding:'10px 14px',borderBottom:'1px solid #e2e8f0'}}><strong>Payment Receipt</strong><button type="button" onClick={()=>setActiveReceipt(null)} style={btn(false,{padding:'6px 10px'})}>✕ Close</button></div><div style={{flex:1,minHeight:0,overflow:'auto',display:'flex',alignItems:'center',justifyContent:'center',background:'#f8fafc',padding:8}}>{activeReceiptIsImage?<img src={activeReceipt} alt="Payment receipt" style={{display:'block',maxWidth:'100%',maxHeight:'100%',width:'auto',height:'auto',objectFit:'contain',margin:'auto'}}/>:<iframe title="Payment receipt preview" src={activeReceipt} style={{border:0,width:'100%',height:'100%',minHeight:0,background:'#fff'}}/>}</div></div></div>}
 {showAdminBooking&&<div style={{position:'fixed',inset:0,zIndex:1100,background:'rgba(0,0,0,.5)',display:'grid',placeItems:'center',padding:16}}><div className="admin-booking-modal" style={{background:'white',padding:22,borderRadius:16,width:'min(1000px,100%)',maxHeight:'92vh',overflowY:'auto',boxShadow:'0 20px 60px rgba(0,0,0,.2)'}}><div style={{display:'flex',justifyContent:'space-between',gap:12,alignItems:'center',flexWrap:'wrap'}}><div><h2 style={{margin:'0 0 4px'}}>Admin Booking</h2><p style={{color:'#64748b',margin:0}}>Select multiple available court slots to create a confirmed reservation without payment receipt or phone number.</p></div><button type="button" style={btn()} onClick={()=>setShowAdminBooking(false)}>✕ Close</button></div><form onSubmit={async e=>{e.preventDefault();if(!adminName.trim()){setError('Enter the booker name.');return}if(adminSelectedSlots.length===0){setError('Select at least one available slot.');return}const collision=adminSelectedSlots.some(key=>{const [court,start]=key.split('|');return bookings.some(b=>b.booking_date===adminDate&&b.court_number===Number(court)&&['pending','confirmed'].includes(b.status)&&b.start_time.slice(0,5)===start)});if(collision){setError('One or more selected slots are no longer available. Refresh and select again.');return}const groupId=crypto.randomUUID();const rows=adminSelectedSlots.map(key=>{const [court,start]=key.split('|');const slot=slots.find(s=>s.start===start)!;return {booking_group_id:groupId,booking_date:adminDate,court_number:Number(court),start_time:`${slot.start}:00`,end_time:`${slot.end}:00`,booker_name:adminName.trim(),phone_number:null,receipt_path:null,amount_due:0,amount_paid:0,status:'confirmed',payment_method:'pay_at_venue',admin_notes:'Created by admin',verified_by:session.user.id,verified_at:new Date().toISOString()}});const {error}=await supabase.from('bookings').insert(rows);if(error){setError(error.message);return}setShowAdminBooking(false);setAdminName('');setAdminSelectedSlots([]);await loadBookings()}} style={{display:'grid',gap:12,marginTop:16}}><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:12}}><input required placeholder="Booker name" value={adminName} onChange={e=>setAdminName(e.target.value)} style={input}/><input type="date" required value={adminDate} onChange={e=>{setAdminDate(e.target.value);setAdminSelectedSlots([])}} style={input}/></div><div style={{overflowX:'auto',border:'1px solid #dbe4ef',borderRadius:12}}><table className="admin-court-table" style={{borderCollapse:'collapse',minWidth:0,width:'100%',tableLayout:'fixed'}}><thead><tr><th style={{width:'27%',padding:6,textAlign:'left',background:'#e2e8f0',fontSize:12}}>Time</th>{courts.map(c=><th key={c} style={{width:`${73/Math.max(courtCount,1)}%`,padding:6,background:'#e2e8f0',fontSize:12}}>Court {c}</th>)}</tr></thead><tbody>{slots.map(slot=><tr key={slot.start}><td style={{padding:4,border:'1px solid #e2e8f0',whiteSpace:'nowrap',fontSize:11,fontWeight:600}}>{range(slot.start,slot.end)}</td>{courts.map(c=>{const key=`${c}|${slot.start}`,booked=bookings.some(b=>b.booking_date===adminDate&&b.court_number===c&&b.start_time.slice(0,5)===slot.start&&['pending','confirmed'].includes(b.status)),past=pastCutoff(adminDate,slot.start),selected=adminSelectedSlots.includes(key),disabled=booked||past;return <td key={c} style={{padding:3,border:'1px solid #e2e8f0',minWidth:0}}><button type="button" disabled={disabled} onClick={()=>setAdminSelectedSlots(prev=>selected?prev.filter(x=>x!==key):[...prev,key])} style={{width:'100%',minHeight:28,borderRadius:5,border:'1px solid '+(selected?'#2563eb':'transparent'),padding:'4px 2px',fontSize:10,lineHeight:1.2,background:selected?'#dbeafe':past?'#e2e8f0':booked?'#fee2e2':'#dcfce7',color:selected?'#1d4ed8':past?'#64748b':booked?'#991b1b':'#166534',fontWeight:700,cursor:disabled?'not-allowed':'pointer',overflowWrap:'anywhere'}}>{past?'Past':booked?'Booked':selected?'Selected':'Available'}</button></td>})}</tr>)}</tbody></table></div><div style={{background:'#eff6ff',padding:12,borderRadius:9}}><strong>{adminSelectedSlots.length} slot(s) selected</strong><div style={{marginTop:5,color:'#334155'}}>{adminSelectedSlots.map(key=>{const [c,start]=key.split('|'),slot=slots.find(s=>s.start===start);return `Court ${c} ${slot?range(slot.start,slot.end):start}`}).join(' · ')||'Select available court slots above.'}</div></div><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button type="submit" style={btn(true)}>Create Confirmed Booking</button><button type="button" style={btn()} onClick={()=>{setShowAdminBooking(false);setAdminSelectedSlots([])}}>Cancel</button></div></form></div></div>}
 {rebookGroup&&<div style={{position:'fixed',inset:0,zIndex:1100,background:'rgba(0,0,0,.5)',display:'grid',placeItems:'center',padding:16}}>
    <div style={{background:'white',padding:22,borderRadius:16,width:'min(760px,100%)',maxHeight:'90vh',overflowY:'auto',boxShadow:'0 20px 60px rgba(0,0,0,.2)'}}>
      <h2 style={{marginTop:0}}>Rebook Reservation</h2>
      <p style={{color:'#64748b'}}>Choose the original time slots to move. You can rebook the entire reservation or only selected slots.</p>
      <div style={{border:'1px solid #dbe4ef',borderRadius:10,padding:12,marginBottom:14}}>
        <strong>Original reservation</strong>
        <div style={{display:'grid',gap:8,marginTop:10}}>
          {rebookGroup.map(b=><label key={b.id} style={{display:'flex',gap:10,alignItems:'center',padding:9,background:'#f8fafc',borderRadius:8}}>
            <input type="checkbox" checked={selectedRebookIds.includes(b.id)} onChange={e=>setSelectedRebookIds(prev=>e.target.checked?[...prev,b.id]:prev.filter(id=>id!==b.id))}/>
            <span>{fmtDate(b.booking_date)} · Court {b.court_number} · {range(b.start_time,b.end_time)}</span>
          </label>)}
        </div>
      </div>
      {selectedRebookIds.length>0&&<form onSubmit={async e=>{
        e.preventDefault();
        const selected=rebookGroup.filter(b=>selectedRebookIds.includes(b.id));
        if(selected.length!==rebookSlots.length){setError('Choose exactly one replacement time slot for each selected original slot.');return}
        const replacement=rebookSlots.map(s=>({start:s,end:`${String(Number(s.slice(0,2))+1).padStart(2,'0')}:00`}));
        if(new Set(rebookSlots).size!==rebookSlots.length){setError('Replacement time slots must be unique.');return}
        if(replacement.some(x=>pastCutoff(rebookDate,x.start))){setError('Past time slots cannot be selected for rebooking.');return}
        const selectedIds=new Set(selected.map(b=>b.id));
        const conflict=bookings.some(x=>!selectedIds.has(x.id)&&x.booking_date===rebookDate&&x.court_number===Number(rebookCourt)&&['pending','confirmed'].includes(x.status)&&replacement.some(r=>x.start_time<`${r.end}:00`&&x.end_time>`${r.start}:00`));
        if(conflict){setError('One or more replacement slots are already occupied.');return}
        try{
          for(let i=0;i<selected.length;i++){
            const b=selected[i],r=replacement[i];
            const {error}=await supabase.from('bookings').update({booking_date:rebookDate,court_number:Number(rebookCourt),start_time:`${r.start}:00`,end_time:`${r.end}:00`}).eq('id',b.id);
            if(error)throw error;
            const logNote=`REBOOKED: ${b.booking_date} Court ${b.court_number} ${range(b.start_time,b.end_time)} → ${rebookDate} Court ${Number(rebookCourt)} ${range(`${r.start}:00`,`${r.end}:00`)}`;
            const {error:logError}=await supabase.from('booking_status_logs').insert({booking_id:b.id,previous_status:b.status,new_status:b.status,changed_by:session.user.id,notes:logNote});
            if(logError)console.warn('Rebooking log insert failed',logError);
          }
          setRebookGroup(null);setSelectedRebookIds([]);setRebookSlots([]);await loadBookings();
        }catch(err:any){setError(err.message||'Rebooking failed.')}
      }} style={{display:'grid',gap:12}}>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12}}>
          <label>New date<input type="date" required value={rebookDate} onChange={e=>setRebookDate(e.target.value)} style={input}/></label>
          <label>New court<select value={rebookCourt} onChange={e=>setRebookCourt(e.target.value)} style={input}>{courts.map(c=><option key={c} value={c}>Court {c}</option>)}</select></label>
        </div>
        <div style={{border:'1px solid #dbe4ef',borderRadius:10,padding:12}}>
          <strong>Replacement time slots ({selectedRebookIds.length} required)</strong>
          <p style={{margin:'6px 0',color:'#64748b'}}>Select the same number of new hourly slots as the original slots selected above.</p>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:8,marginTop:10}}>
            {slots.map(s=>{
              const past=pastCutoff(rebookDate,s.start),occupied=bookings.some(b=>!selectedRebookIds.includes(b.id)&&b.booking_date===rebookDate&&b.court_number===Number(rebookCourt)&&['pending','confirmed'].includes(b.status)&&b.start_time<`${s.end}:00`&&b.end_time>`${s.start}:00`);
              const chosen=rebookSlots.includes(s.start),disabled=past||occupied;
              return <button type="button" key={s.start} disabled={disabled} onClick={()=>setRebookSlots(prev=>chosen?prev.filter(x=>x!==s.start):prev.length<selectedRebookIds.length?[...prev,s.start]:prev)} style={{padding:10,borderRadius:8,border:'1px solid '+(chosen?'#2563eb':'#cbd5e1'),background:chosen?'#dbeafe':disabled?'#e2e8f0':'#dcfce7',color:disabled?'#64748b':chosen?'#1d4ed8':'#166534',cursor:disabled?'not-allowed':'pointer',fontWeight:700}}>{range(s.start,s.end)}{past?' · Past':occupied?' · Occupied':chosen?' · Selected':' · Available'}</button>
            })}
          </div>
        </div>
        <div style={{background:'#eff6ff',padding:12,borderRadius:9}}>
          <strong>Rebooking summary</strong><p style={{margin:'6px 0'}}>Moving {selectedRebookIds.length} slot(s) to {fmtDate(rebookDate)} · Court {rebookCourt} · {rebookSlots.map(s=>range(s,`${String(Number(s.slice(0,2))+1).padStart(2,'0')}:00`)).join(', ')||'Select replacement slots'}</p>
        </div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button type="submit" disabled={selectedRebookIds.length===0||rebookSlots.length!==selectedRebookIds.length} style={btn(true,{opacity:selectedRebookIds.length===0||rebookSlots.length!==selectedRebookIds.length?0.5:1})}>Confirm Rebooking</button><button type="button" style={btn()} onClick={()=>setRebookGroup(null)}>Cancel</button></div>
      </form>}
    </div>
  </div>}
 </main>
}
