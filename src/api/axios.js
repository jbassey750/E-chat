import axios from "axios";

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "https://love-links.miinify.com/api"
).replace(/\/$/, "");
export const AUTH_FAILURE_EVENT = "moderator:unauthorized";

const api = axios.create({
  baseURL: API_BASE_URL,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      window.dispatchEvent(new Event(AUTH_FAILURE_EVENT));
    }

    return Promise.reject(error);
  },
);

export default api;