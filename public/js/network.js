// Unified Wi-Fi LAN (WebSocket) multiplayer client with BroadcastChannel local multi-tab fallback.
(function (root) {
  'use strict';

  class NetworkClient {
    constructor(onEvent) {
      this.onEvent = onEvent || (() => {});
      this.ws = null;
      this.bc = null;
      this.mode = 'offline'; // 'ws' | 'local' | 'offline'
      this.connected = false;
      this.myId = 'local_' + Math.random().toString(36).slice(2, 8);
      this.lanUrls = [];
      this.currentRoom = null;
      this.rooms = [];
      this.profile = { name: 'Гонщик', appearance: null };
      this._localRooms = new Map();
      this._retryTimer = null;
    }

    connect(profile) {
      if (profile) this.profile = { ...this.profile, ...profile };
      this._tryWebSocket();
    }

    _tryWebSocket() {
      if (!root.location || !root.location.host || root.location.protocol === 'file:') {
        this._initLocalFallback();
        return;
      }
      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
        return;
      }

      const wsProto = root.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${wsProto}//${root.location.host}/ws`;
      let opened = false;

      try {
        const ws = new WebSocket(url);
        this.ws = ws;

        const failTimer = setTimeout(() => {
          if (!opened && this.mode !== 'ws') {
            try { ws.close(); } catch (_) {}
            this._initLocalFallback();
          }
        }, 2500);

        ws.addEventListener('open', () => {
          opened = true;
          clearTimeout(failTimer);
          this.mode = 'ws';
          this.connected = true;
          this._sendWs({
            type: 'hello',
            name: this.profile.name,
            appearance: this.profile.appearance
          });
          this.onEvent({ type: 'connection', mode: 'ws', connected: true });
        });

        ws.addEventListener('message', (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            this._handleServerMsg(msg);
          } catch (_) {}
        });

        ws.addEventListener('close', () => {
          clearTimeout(failTimer);
          if (this.mode === 'ws') {
            this.connected = false;
            this.onEvent({ type: 'connection', mode: 'offline', connected: false });
          } else {
            this._initLocalFallback();
          }
          clearTimeout(this._retryTimer);
          this._retryTimer = setTimeout(() => this._tryWebSocket(), 5000);
        });

        ws.addEventListener('error', () => {
          if (!opened) {
            clearTimeout(failTimer);
            this._initLocalFallback();
          }
        });
      } catch (_) {
        this._initLocalFallback();
      }
    }

    _initLocalFallback() {
      if (this.mode === 'local') return;
      if (typeof BroadcastChannel !== 'undefined') {
        this.bc = new BroadcastChannel('race_track_apex_lan_v1');
        this.mode = 'local';
        this.connected = true;
        this.bc.onmessage = (ev) => this._handleLocalMsg(ev.data);
        this._sendBc({ type: 'discover' });
        this.onEvent({ type: 'connection', mode: 'local', connected: true });
      } else {
        this.mode = 'offline';
        this.connected = false;
        this.onEvent({ type: 'connection', mode: 'offline', connected: false });
      }
    }

    _sendWs(obj) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(obj));
      }
    }

    _sendBc(obj) {
      if (this.bc) {
        try { this.bc.postMessage({ ...obj, sender: this.myId }); } catch (_) {}
      }
    }

    _handleServerMsg(msg) {
      if (msg.type === 'welcome') {
        this.myId = msg.id;
        this.lanUrls = msg.lanUrls || [];
        this.onEvent({ type: 'welcome', id: this.myId, lanUrls: this.lanUrls });
      } else if (msg.type === 'rooms') {
        this.rooms = msg.rooms || [];
        if (msg.lanUrls) this.lanUrls = msg.lanUrls;
        this.onEvent({ type: 'rooms', rooms: this.rooms, lanUrls: this.lanUrls });
      } else if (msg.type === 'room_joined' || msg.type === 'room_update') {
        this.currentRoom = msg.room;
        this.onEvent(msg);
      } else if (msg.type === 'left_room') {
        this.currentRoom = null;
        this.onEvent(msg);
      } else {
        this.onEvent(msg);
      }
    }

    // Minimal multi-tab room sync via BroadcastChannel when running without Node server
    _handleLocalMsg(msg) {
      if (!msg || msg.sender === this.myId) return;
      if (msg.type === 'discover' && this.currentRoom && this.currentRoom.hostId === this.myId) {
        this._sendBc({ type: 'room_ad', room: this.currentRoom });
      } else if (msg.type === 'room_ad' && msg.room) {
        this._localRooms.set(msg.room.code, msg.room);
        this.rooms = Array.from(this._localRooms.values()).filter((r) => r.status === 'lobby').map((r) => ({
          code: r.code,
          trackId: r.trackId,
          laps: r.laps,
          playerCount: r.players.length,
          maxPlayers: 10,
          hostName: (r.players[0] && r.players[0].name) || 'Игрок'
        }));
        this.onEvent({ type: 'rooms', rooms: this.rooms, lanUrls: [] });
      } else if (msg.type === 'join_req' && this.currentRoom && this.currentRoom.hostId === this.myId && this.currentRoom.code === msg.code) {
        if (this.currentRoom.players.length < 10 && this.currentRoom.status === 'lobby') {
          const exists = this.currentRoom.players.find((p) => p.id === msg.player.id);
          if (!exists) this.currentRoom.players.push({ ...msg.player, slot: this.currentRoom.players.length, ready: true, isHost: false });
          this._sendBc({ type: 'room_update', code: this.currentRoom.code, room: this.currentRoom });
          this.onEvent({ type: 'room_update', room: this.currentRoom });
        }
      } else if (msg.type === 'room_update' && this.currentRoom && this.currentRoom.code === msg.code) {
        this.currentRoom = msg.room;
        this.onEvent({ type: 'room_update', room: msg.room });
      } else if (msg.type === 'room_update' && this._pendingJoin === msg.code) {
        this._pendingJoin = null;
        this.currentRoom = msg.room;
        this.onEvent({ type: 'room_joined', room: msg.room });
      } else if (msg.type === 'race_start' && this.currentRoom && this.currentRoom.code === msg.code) {
        this.currentRoom.status = 'racing';
        this.onEvent(msg);
      } else if (msg.type === 'car_state' && this.currentRoom && this.currentRoom.code === msg.code) {
        this.onEvent(msg);
      } else if (msg.type === 'bot_states' && this.currentRoom && this.currentRoom.code === msg.code) {
        this.onEvent(msg);
      } else if (msg.type === 'player_left' && this.currentRoom && this.currentRoom.code === msg.code) {
        this.currentRoom.players = this.currentRoom.players.filter((p) => p.id !== msg.id);
        this.onEvent({ type: 'room_update', room: this.currentRoom });
        this.onEvent({ type: 'player_left', id: msg.id });
      }
    }

    updateProfile(name, appearance) {
      this.profile = { name, appearance };
      if (this.mode === 'ws') {
        this._sendWs({ type: 'update_profile', name, appearance });
      }
    }

    listRooms() {
      if (this.mode === 'ws') this._sendWs({ type: 'list_rooms' });
      else if (this.mode === 'local') this._sendBc({ type: 'discover' });
    }

    createRoom(trackId, laps) {
      if (this.mode === 'ws') {
        this._sendWs({
          type: 'create_room',
          trackId,
          laps,
          name: this.profile.name,
          appearance: this.profile.appearance
        });
      } else if (this.mode === 'local') {
        const code = Math.random().toString(36).slice(2, 6).toUpperCase();
        this.currentRoom = {
          code,
          hostId: this.myId,
          trackId,
          laps,
          status: 'lobby',
          maxPlayers: 10,
          players: [{
            id: this.myId,
            name: this.profile.name,
            ready: true,
            isHost: true,
            slot: 0,
            appearance: this.profile.appearance
          }]
        };
        this._sendBc({ type: 'room_ad', room: this.currentRoom });
        this.onEvent({ type: 'room_joined', room: this.currentRoom });
      } else {
        this.onEvent({ type: 'error', message: 'Запустите сервер (node server.js) для Wi-Fi мультиплеера' });
      }
    }

    joinRoom(code) {
      const clean = String(code || '').trim().toUpperCase();
      if (!clean) return;
      if (this.mode === 'ws') {
        this._sendWs({
          type: 'join_room',
          code: clean,
          name: this.profile.name,
          appearance: this.profile.appearance
        });
      } else if (this.mode === 'local') {
        this._pendingJoin = clean;
        this._sendBc({
          type: 'join_req',
          code: clean,
          player: { id: this.myId, name: this.profile.name, appearance: this.profile.appearance }
        });
        setTimeout(() => {
          if (this._pendingJoin === clean) {
            this._pendingJoin = null;
            this.onEvent({ type: 'error', message: `Комната ${clean} не найдена` });
          }
        }, 1200);
      }
    }

    leaveRoom() {
      if (this.mode === 'ws') {
        this._sendWs({ type: 'leave_room' });
      } else if (this.mode === 'local' && this.currentRoom) {
        this._sendBc({ type: 'player_left', code: this.currentRoom.code, id: this.myId });
        this.currentRoom = null;
        this.onEvent({ type: 'left_room' });
      }
    }

    updateRoomSettings(trackId, laps) {
      if (this.mode === 'ws') {
        this._sendWs({ type: 'update_room', trackId, laps });
      } else if (this.mode === 'local' && this.currentRoom && this.currentRoom.hostId === this.myId) {
        this.currentRoom.trackId = trackId;
        this.currentRoom.laps = laps;
        this._sendBc({ type: 'room_update', code: this.currentRoom.code, room: this.currentRoom });
        this._sendBc({ type: 'room_ad', room: this.currentRoom });
        this.onEvent({ type: 'room_update', room: this.currentRoom });
      }
    }

    startRace() {
      if (!this.currentRoom) return;
      if (this.mode === 'ws') {
        this._sendWs({ type: 'start_race' });
      } else if (this.mode === 'local' && this.currentRoom.hostId === this.myId) {
        this.currentRoom.status = 'racing';
        const payload = {
          type: 'race_start',
          code: this.currentRoom.code,
          room: this.currentRoom,
          trackId: this.currentRoom.trackId,
          laps: this.currentRoom.laps,
          hostId: this.myId,
          assignments: this.currentRoom.players.map((p, idx) => ({
            id: p.id,
            slot: idx,
            name: p.name,
            appearance: p.appearance
          }))
        };
        this._sendBc(payload);
        this.onEvent(payload);
      }
    }

    backToLobby() {
      if (this.mode === 'ws') {
        this._sendWs({ type: 'back_to_lobby' });
      }
    }

    sendCarState(state) {
      if (!this.currentRoom) return;
      if (this.mode === 'ws') {
        this._sendWs({ type: 'car_state', state });
      } else if (this.mode === 'local') {
        this._sendBc({ type: 'car_state', code: this.currentRoom.code, id: this.myId, state });
      }
    }

    sendBotStates(bots) {
      if (!this.currentRoom) return;
      if (this.mode === 'ws') {
        this._sendWs({ type: 'bot_states', bots });
      } else if (this.mode === 'local') {
        this._sendBc({ type: 'bot_states', code: this.currentRoom.code, bots });
      }
    }

    isInMultiplayerRace() {
      return !!(this.currentRoom && this.currentRoom.status === 'racing');
    }

    isHost() {
      return !!(this.currentRoom && this.currentRoom.hostId === this.myId);
    }
  }

  root.NetworkClient = NetworkClient;
})(typeof window !== 'undefined' ? window : globalThis);
