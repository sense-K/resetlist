self.addEventListener('push',event=>{
 const room=event.data?.json()?.room
 if(!/^[a-f0-9-]{36}$/.test(room))return
 event.waitUntil(self.registration.showNotification('리세리스트',{body:'새 거래 메시지가 있어요.',tag:room,data:{room}}))
})
self.addEventListener('notificationclick',event=>{
 event.notification.close()
 event.waitUntil(clients.openWindow('/chat/?id='+encodeURIComponent(event.notification.data.room)))
})
