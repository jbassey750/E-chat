import { io } from "socket.io-client";
import { API_BASE_URL } from "../src/api/axios";

const SOCKET_URL = API_BASE_URL.replace(/\/api\/?$/, "");

export const socket = io(SOCKET_URL, {
  autoConnect: false,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  withCredentials: true,
});