// Service worker das notificações push (recebe o aviso com o app fechado).
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
firebase.initializeApp({"apiKey":"AIzaSyDs3Evy-CN0vVQg7C3ovUpmvMNjYcqImJA","authDomain":"nsg-estoque.firebaseapp.com","projectId":"nsg-estoque","storageBucket":"nsg-estoque.firebasestorage.app","messagingSenderId":"16667622515","appId":"1:16667622515:web:02a4087e41a37954873e06"});
firebase.messaging();
