() => {
  // Independently compare each selected case and its recorded decisions with the DOM.
  const $=id=>document.getElementById(id)
  const {items,reviews,pages}=JSON.parse($('records').textContent)
  const select=(id,value)=>{
    $(id).value=value
    $(id).dispatchEvent(new Event('change'))
  }
  const check=(value,detail)=>{if(!value)throw Error($('cases').value+' / '+detail)}
  const seen=new Set()
  let opportunities=0,switches=0,windows=0,events=0,proofs=0,comparisons=0
  function timeline(index){
    const page=pages[index]
    check(document.querySelectorAll('.history').length===page.events.length,'events')
    if(seen.has(index))return
    seen.add(index)
    events+=page.events.length
    for(let t=0;t<=12;t++){
      document.querySelectorAll('.tick')[t].click()
      const now=page.events.filter(e=>e.at===t)
      const actions=now.flatMap(e=>e.wins||[])
      const displayed=[...document.querySelectorAll('.decision')]
      check(displayed.length===actions.length,'decisions at '+t)
      const leases=page.events.flatMap(e=>e.wins||[]).filter(d=>d.at<=t&&d.end>t)
      const counters=[...document.querySelectorAll('#chart .name small')]
      check(counters.length===page.stations.length,'counter count')
      page.stations.forEach((site,i)=>{
        const expected=leases.filter(d=>d.attempt===site.id).length+'/'+site.capacity
        check(counters[i].textContent===expected,'occupation of '+site.id)
      })
      for(const [i,d] of actions.entries()){
        const row=displayed[i].textContent
        check(row.includes(d.who.toUpperCase()),'person')
        const choices=d.options.length?'可选 '+d.options.join('、').toUpperCase():'无可选场地'
        check(displayed[i].children[1].textContent===choices,'choices')
        const output=displayed[i].lastChild.textContent
        if(d.attempt)check(output.includes(d.attempt.toUpperCase()),'attempt')
        check(output.includes({used:'使用',wait:'等待',contested:'竞争落选',blocked:'条件不符'}[d.outcome]),'outcome')
        opportunities++
      }
      windows++
    }
  }
  for(const item of items){
    select('cases',item.id)
    const review=reviews[item.review]
    check($('identity').textContent===item.id,'selected')
    check($('remove').length===review.proofs.length,'proofs')
    check($('cross').childElementCount===(review.edges.length||1),'cross')
    check($('exclusions').childElementCount===review.excluded.length,'exclusions')
    check($('comparison').hidden===!review.proofs.length,'comparison')
    timeline(item.trace)
    for(const proof of review.proofs){
      select('remove',proof.removed)
      check($('remove').value===proof.removed,'deletion')
      check($('causes').textContent.includes('影响传到了后来者')===proof.results.some(x=>x.later),'effect')
      const count=pages[item.trace].events.flatMap(e=>e.wins||[]).filter(w=>w.who!==proof.removed).length
      check(document.querySelectorAll('.matrix-row').length===count,'matrix')
      const changes=proof.changes.reduce((n,c)=>n+Number(!!c.free)+Number(!!c.fixed),0)
      check(document.querySelectorAll('.point.changed').length===changes,'changes')
      comparisons+=count
      proofs++
      for(const [offset,mode] of ['free','fixed','solo'].entries()){
        document.querySelectorAll('#variants button')[offset+1].click()
        timeline(proof[mode])
        switches++
      }
    }
  }
  check(seen.size===pages.length,'missing pages')
  return {registrations:items.length,projectedPages:seen.size,events,opportunities,windows,proofs,switches,comparisons}
}
