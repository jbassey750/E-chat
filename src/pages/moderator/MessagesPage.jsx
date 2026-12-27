import { Fragment, useCallback, useContext, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

import api, { API_BASE_URL, AUTH_FAILURE_EVENT } from "../../api/axios";
import { ModeratorContext } from "../../context/ModeratorContextStore";

import AssignmentCard from "../../components/moderation/AssignmentCard";
import MessageComposer from "../../components/moderation/MessageComposer";
import WaitingOverlay from "../../components/common/WaitingOverlay";

const compareMessagesChronologically = (first, second) => {
  const firstTime = new Date(first.createdAt || 0).getTime();
  const secondTime = new Date(second.createdAt || 0).getTime();
  if (firstTime !== secondTime) return firstTime - secondTime;

  return String(first._id || first.id || "").localeCompare(
    String(second._id || second.id || ""),
  );
};

const MessagesPage = () => {
  const { setIsConnected } = useContext(ModeratorContext);
  const [assignment, setAssignment] = useState(null);
  const [messages, setMessages] = useState([]);

  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isWaitingForReply, setIsWaitingForReply] = useState(false);

  const [error, setError] = useState("");
  const [assignmentNotice, setAssignmentNotice] = useState(null);

  const assignmentRef = useRef(null);
  const socketRef = useRef(null);
  const connectionStatusRef = useRef({ socket: false, sse: false });
  const isSubmittingRef = useRef(false);
  const assignmentRefreshVersionRef = useRef(0);
  const historyLoadVersionRef = useRef(0);
  const messageImageUrlsRef = useRef(new Set());
  const completedAssignmentIdsRef = useRef(new Set());
  const lastEventIdRef = useRef(null);

  // =========================================================
  // AUTO SCROLL REF
  // =========================================================

  const messagesEndRef = useRef(null);

  // =========================================================
  // Keep assignment ref updated
  // =========================================================

  useEffect(() => {
    assignmentRef.current = assignment;
  }, [assignment]);

  useEffect(
    () => () => {
      messageImageUrlsRef.current.forEach((imageUrl) =>
        URL.revokeObjectURL(imageUrl),
      );
      messageImageUrlsRef.current.clear();
    },
    [],
  );

  // =========================================================
  // AUTO SCROLL TO LATEST MESSAGE
  // =========================================================

  useEffect(() => {
    if (messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "end",
      });
    }
  }, [messages]);

  // =========================================================
  // Get message sender type
  // =========================================================

  const getSenderType = (message, currentAssignment) => {
    if (!message || !currentAssignment) {
      return "real";
    }

    const fakeUserId =
      currentAssignment.fakeUser?._id || currentAssignment.fakeUser;

    const senderId = message.sender?._id || message.sender;

    if (
      fakeUserId &&
      senderId &&
      fakeUserId.toString() === senderId.toString()
    ) {
      return "fake";
    }

    return "real";
  };

  const loadMessageImage = async (message) => {
    const existingImage = message.image || message.mediaUrl;
    if (existingImage) return existingImage;
    if (!message.imageFileId || !message._id) return null;

    try {
      const response = await api.get(`/messages/${message._id}/image`, {
        responseType: "blob",
      });
      const imageUrl = URL.createObjectURL(response.data);
      messageImageUrlsRef.current.add(imageUrl);
      return imageUrl;
    } catch (imageError) {
      console.error("Failed to load assigned chat image:", imageError.message);
      return null;
    }
  };

  // =========================================================
  // Load complete chat history
  // =========================================================

  const loadChatHistory = useCallback(async (chatId, currentAssignment) => {
    if (!chatId || !currentAssignment) {
      return [];
    }

    try {
      const response = await api.get(`/messages/${chatId}`);

      if (!response.data?.success) {
        throw new Error(
          response.data?.message || "Unable to load chat history.",
        );
      }

      const serverMessages = response.data.messages || [];

      const formattedMessages = await Promise.all(
        serverMessages.map(async (message) => ({
          ...message,
          image: await loadMessageImage(message),
          senderType: getSenderType(message, currentAssignment),
          createdAt: message.createdAt || new Date().toISOString(),
        })),
      );

      return formattedMessages.sort(compareMessagesChronologically);
    } catch (error) {
      console.error("Failed to load chat history:", error.message);
      throw error;
    }
  }, []);

  // =========================================================
  // Determine whether moderator should be waiting
  // =========================================================

  const determineWaitingState = (chatMessages) => {
    if (!chatMessages || chatMessages.length === 0) {
      return false;
    }

    const lastMessage = chatMessages[chatMessages.length - 1];

    if (lastMessage.senderType === "fake") {
      return true;
    }

    return false;
  };

  // =========================================================
  // Display a new assignment
  // =========================================================

  const activateAssignment = useCallback(async (incomingAssignment) => {
    if (!incomingAssignment) {
      return;
    }

    const assignmentId = incomingAssignment.assignmentId?.toString();
    if (
      assignmentId &&
      completedAssignmentIdsRef.current.has(assignmentId)
    ) {
      return;
    }

    const chatId = incomingAssignment.chatId?._id || incomingAssignment.chatId;

    if (!chatId) {
      console.error("Assignment does not contain a chat ID.");
      return;
    }

    try {
      const updatedAssignment = {
        ...incomingAssignment,
        chatId,
      };

      setAssignment(updatedAssignment);

      assignmentRef.current = updatedAssignment;
      setMessages([]);

      const historyVersion = ++historyLoadVersionRef.current;
      const history = await loadChatHistory(chatId, updatedAssignment);

      if (
        historyVersion !== historyLoadVersionRef.current ||
        (assignmentId &&
          completedAssignmentIdsRef.current.has(assignmentId)) ||
        assignmentRef.current?.assignmentId?.toString() !== assignmentId
      ) {
        return;
      }

      setMessages(history);

      const shouldWait = determineWaitingState(history);

      setIsWaitingForReply(shouldWait);
    } catch (error) {
      console.error("Unable to activate assignment:", error.message);

      setError(
        error.response?.data?.message ||
          error.message ||
          "Unable to load conversation.",
      );
    }
  }, [loadChatHistory]);

  const clearWorkspace = useCallback(() => {
    historyLoadVersionRef.current += 1;
    assignmentRef.current = null;
    setAssignment(null);
    setMessages([]);
    setIsWaitingForReply(true);
    setAssignmentNotice(null);
    setError("");
    messageImageUrlsRef.current.forEach((imageUrl) =>
      URL.revokeObjectURL(imageUrl),
    );
    messageImageUrlsRef.current.clear();
  }, []);

  // =========================================================
  // Load moderator profile, realtime transports, and assignments
  // =========================================================

  useEffect(() => {
    let mounted = true;
    let stopped = false;
    let controller;
    let socket;
    const sseUrl = `${API_BASE_URL}/events/stream`;
    const updateConnectionStatus = () => {
      if (mounted) {
        setIsConnected(
          connectionStatusRef.current.socket && connectionStatusRef.current.sse,
        );
      }
    };

    const refreshAssignments = async (preferredAssignmentId = null) => {
      const requestVersion = ++assignmentRefreshVersionRef.current;
      const response = await api.get("/moderator/assignments");
      if (!response.data?.success) {
        throw new Error(
          response.data?.message || "Unable to load assignments.",
        );
      }
      if (
        !mounted ||
        requestVersion !== assignmentRefreshVersionRef.current
      ) {
        return;
      }

      const now = Date.now();
      const activeAssignments = (response.data.chats || []).filter(
        (item) =>
          item.status === "active" &&
          item.expiresAt &&
          new Date(item.expiresAt).getTime() > now,
      );
      const preferredAssignment = preferredAssignmentId
        ? activeAssignments.find(
            (item) =>
              item.assignmentId?.toString() ===
              preferredAssignmentId.toString(),
          )
        : null;
      const selectedAssignment = preferredAssignment || activeAssignments[0];

      if (!selectedAssignment) {
        clearWorkspace();
        return;
      }

      await activateAssignment(selectedAssignment);
    };

    const handleStreamEvent = (event) => {
      if (event.id) lastEventIdRef.current = event.id;

      const { type, data } = event;
      if (type === "assignment-completed") {
        const completedId = data?.assignmentId?.toString();
        if (!completedId) return;
        completedAssignmentIdsRef.current.add(completedId);
        if (
          assignmentRef.current?.assignmentId?.toString() === completedId
        ) {
          assignmentRefreshVersionRef.current += 1;
          clearWorkspace();
        }
        return;
      }

      if (type === "sync-required") {
        void refreshAssignments().catch((error) => {
          console.error("Unable to synchronize moderator assignments:", error);
          if (mounted) {
            setError(
              error.response?.data?.message ||
                error.message ||
                "Unable to refresh assignments.",
            );
          }
        });
        return;
      }

      if (type === "assignment-expired") {
        const expiredId = data?.assignmentId?.toString();
        if (
          expiredId &&
          assignmentRef.current?.assignmentId?.toString() === expiredId
        ) {
          assignmentRefreshVersionRef.current += 1;
          clearWorkspace();
        }
        return;
      }

      if (type === "assignment-transferred") {
        void refreshAssignments(data?.assignmentId).catch((error) => {
          console.error("Unable to load assigned conversation:", error);
          if (mounted) {
            setError(
              error.response?.data?.message ||
                error.message ||
                "Unable to load new conversation.",
            );
          }
        });
      }
    };

    const handleSocketEvent = (event) => {
      if (!event?.type) return;
      const { type, data } = event;

      if (type === "fake-account-message") {
        void refreshAssignments(data?.assignmentId).catch((error) => {
          console.error("Unable to load assigned conversation:", error);
          if (mounted) {
            setError(
              error.response?.data?.message ||
                error.message ||
                "Unable to load new conversation.",
            );
          }
        });
        return;
      }

      if (type === "new-message" && data) {
        const currentAssignment = assignmentRef.current;
        const currentChatId =
          currentAssignment?.chatId?._id || currentAssignment?.chatId;
        const messageChatId = data.chat?._id || data.chat;
        if (
          !currentAssignment ||
          !messageChatId ||
          currentChatId?.toString() !== messageChatId.toString()
        ) {
          return;
        }

        const historyVersion = ++historyLoadVersionRef.current;
        void loadChatHistory(currentChatId, currentAssignment)
          .then((history) => {
            if (
              historyVersion !== historyLoadVersionRef.current ||
              assignmentRef.current?.assignmentId?.toString() !==
              currentAssignment.assignmentId?.toString()
            ) {
              return;
            }
            setMessages(history);
            setIsWaitingForReply(determineWaitingState(history));
          })
          .catch((error) => {
            console.error("Unable to reload chat history:", error);
          });
      }
    };

    const consumeStream = async (response, signal) => {
      if (!response.body) {
        throw new Error("SSE response has no readable body.");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) throw new Error("SSE stream closed.");
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const dataLines = frame
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart());
          if (dataLines.length) {
            try {
              handleStreamEvent(JSON.parse(dataLines.join("\n")));
            } catch (error) {
              console.error("Failed to parse moderator SSE event:", error);
            }
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
    };

    const runStream = async () => {
      let retryDelay = 1000;
      while (!stopped) {
        controller = new AbortController();
        try {
          const token = localStorage.getItem("token");
          if (!token) {
            connectionStatusRef.current.sse = false;
            updateConnectionStatus();
            window.dispatchEvent(new Event(AUTH_FAILURE_EVENT));
            return;
          }
          const headers = { Authorization: `Bearer ${token}` };
          if (lastEventIdRef.current) {
            headers["Last-Event-ID"] = lastEventIdRef.current;
          }
          console.info("Connecting moderator SSE:", sseUrl);
          const response = await fetch(sseUrl, {
            method: "GET",
            headers,
            credentials: "include",
            signal: controller.signal,
          });

          if (response.status === 401 || response.status === 403) {
            connectionStatusRef.current.sse = false;
            updateConnectionStatus();
            console.warn("Moderator SSE authorization rejected:", {
              url: sseUrl,
              status: response.status,
            });
            if (response.status === 401) {
              window.dispatchEvent(new Event(AUTH_FAILURE_EVENT));
            }
            return;
          }
          if (!response.ok) {
            throw new Error(`SSE stream returned HTTP ${response.status}.`);
          }

          retryDelay = 1000;
          connectionStatusRef.current.sse = true;
          updateConnectionStatus();
          console.info("Moderator SSE connected:", {
            url: sseUrl,
            status: response.status,
          });
          void refreshAssignments().catch((error) => {
            console.error("Unable to refresh moderator assignments:", error);
          });
          await consumeStream(response, controller.signal);
        } catch (error) {
          if (stopped || error.name === "AbortError") return;
          connectionStatusRef.current.sse = false;
          updateConnectionStatus();
          console.error("Moderator SSE connection error:", {
            url: sseUrl,
            message: error.message,
            retryDelay,
          });
          await new Promise((resolve) => setTimeout(resolve, retryDelay));
          retryDelay = Math.min(retryDelay * 2, 30000);
        }
      }
    };

    const initializeModerator = async () => {
      try {
        setLoading(true);
        setError("");
        const profileResponse = await api.get("/profile/me");
        if (!profileResponse.data?.success) {
          throw new Error("Unable to load moderator profile.");
        }
        if (profileResponse.data.user.role !== "moderator") {
          throw new Error("Moderator access required.");
        }
        if (!mounted) return;

        const token = localStorage.getItem("token");
        if (!token) {
          window.dispatchEvent(new Event(AUTH_FAILURE_EVENT));
          return;
        }

        socket = io(new URL(API_BASE_URL).origin, {
          auth: { token },
          withCredentials: true,
        });
        socketRef.current = socket;
        socket.on("connect", () => {
          connectionStatusRef.current.socket = true;
          updateConnectionStatus();
        });
        socket.on("disconnect", () => {
          connectionStatusRef.current.socket = false;
          updateConnectionStatus();
        });
        socket.on("connect_error", (socketError) => {
          connectionStatusRef.current.socket = false;
          updateConnectionStatus();
          console.error("Moderator Socket.IO connection error:", socketError.message);
          if (/auth|token/i.test(socketError.message)) {
            window.dispatchEvent(new Event(AUTH_FAILURE_EVENT));
          }
        });
        socket.on("chat:event", handleSocketEvent);

        void runStream();
        await refreshAssignments();
      } catch (error) {
        console.error("Moderator Messages initialization error:", error);
        if (mounted) {
          setError(
            error.response?.data?.message ||
              error.message ||
              "Unable to load moderator messages.",
          );
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    void initializeModerator();

    return () => {
      mounted = false;
      stopped = true;
      controller?.abort();
      connectionStatusRef.current = { socket: false, sse: false };
      socket?.disconnect();
      socketRef.current = null;
      setIsConnected(false);
    };
  }, [
    activateAssignment,
    clearWorkspace,
    loadChatHistory,
    setIsConnected,
  ]);

  // =========================================================
  // Send moderator reply
  // =========================================================

  const handleSendMessage = async (text) => {
    if (!text.trim() || isSubmittingRef.current) return false;

    const submittedAssignment = assignmentRef.current;
    if (!submittedAssignment) {
      console.error("No active assignment.");
      return false;
    }

    const submittedAssignmentId =
      submittedAssignment.assignmentId?.toString();
    if (!submittedAssignmentId) {
      console.error("Assignment ID is missing.");
      return false;
    }

    try {
      isSubmittingRef.current = true;
      setIsSubmitting(true);
      setError("");

      const socket = socketRef.current;
      if (!socket?.connected) {
        throw new Error("Chat connection is unavailable. Please retry.");
      }

      await new Promise((resolve, reject) => {
        socket.timeout(20000).emit(
          "moderator:reply",
          {
            assignmentId: submittedAssignmentId,
            message: text.trim(),
            messageType: "text",
          },
          (timeoutError, result) => {
            if (timeoutError) {
              reject(new Error("Message send timed out. Please retry."));
              return;
            }
            if (result?.success) {
              resolve(result);
              return;
            }

            const error = new Error(
              result?.message || "Failed to send message.",
            );
            error.response = {
              status: result?.statusCode || 500,
              data: result,
            };
            reject(error);
          },
        );
      });

      completedAssignmentIdsRef.current.add(submittedAssignmentId);
      if (
        assignmentRef.current?.assignmentId?.toString() ===
        submittedAssignmentId
      ) {
        assignmentRefreshVersionRef.current += 1;
        clearWorkspace();
      }
      return true;
    } catch (err) {
      console.error("Moderator send message error:", err.message);

      const errorCode = err.response?.data?.code;

      if (errorCode === "CHAT_EXPIRED") {
        if (
          assignmentRef.current?.assignmentId?.toString() ===
          submittedAssignmentId
        ) {
          clearWorkspace();
          setAssignmentNotice({
            type: "expired",
            message:
              "Your chat session has expired. This conversation will be reassigned to another moderator.",
            showReload: false,
          });
        }
        return false;
      }

      setError(
        err.response?.data?.message || err.message || "Failed to send message.",
      );
      return false;
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // =========================================================
  // Loading
  // =========================================================

  if (loading) {
    return (
      <div className="container-fluid py-4">
        <WaitingOverlay />
      </div>
    );
  }

  // =========================================================
  // Error
  // =========================================================

  if (error && !assignment) {
    return (
      <div className="container-fluid py-4">
        <div className="alert alert-danger">{error}</div>
      </div>
    );
  }

  // =========================================================
  // WAITING STATE
  // =========================================================

  if (!assignment) {
    return (
      <div className="container-fluid py-4">
        {assignmentNotice && (
          <div
            className="position-fixed top-0 start-50 translate-middle-x mt-4"
            style={{
              zIndex: 9999,
              width: "min(90%, 500px)",
            }}
          >
            <div
              className="card shadow-lg border-0"
              style={{
                background: "#6f42c1",
                color: "#fff",
                borderRadius: "12px",
              }}
            >
              <div className="card-body p-4 text-center">
                <h5 className="fw-bold mb-2">
                  {assignmentNotice.type === "expired"
                    ? "Chat Session Expired"
                    : "New Conversation Assigned"}
                </h5>

                <p className="mb-3">{assignmentNotice.message}</p>

                <button
                  type="button"
                  className="btn btn-light px-4 fw-semibold"
                  onClick={() => {
                    if (assignmentNotice?.showReload) {
                      window.location.reload();
                      return;
                    }

                    setAssignmentNotice(null);
                  }}
                >
                  {assignmentNotice?.showReload ? "Reload Page" : "OK"}
                </button>
              </div>
            </div>
          </div>
        )}
        <WaitingOverlay />
      </div>
    );
  }

  // =========================================================
  // MAIN CHAT UI
  // =========================================================

  return (
    <div className="container-fluid py-4">
      {assignmentNotice && (
        <div
          className="position-fixed top-0 start-50 translate-middle-x mt-4"
          style={{
            zIndex: 9999,
            width: "min(90%, 500px)",
          }}
        >
          <div
            className="card shadow-lg border-0"
            style={{
              background: "#6f42c1",
              color: "#fff",
              borderRadius: "12px",
            }}
          >
            <div className="card-body p-4 text-center">
              <h5 className="fw-bold mb-2">
                {assignmentNotice.type === "expired"
                  ? "Chat Session Expired"
                  : "New Conversation Assigned"}
              </h5>

              <p className="mb-3">{assignmentNotice.message}</p>
              <button
                type="button"
                className="btn btn-light px-4 fw-semibold"
                onClick={() => {
                  if (assignmentNotice?.showReload) {
                    window.location.reload();
                    return;
                  }

                  setAssignmentNotice(null);
                }}
              >
                {assignmentNotice?.showReload ? "Reload Page" : "OK"}
              </button>
            </div>
          </div>
        </div>
      )}

      {error && <div className="alert alert-danger">{error}</div>}

      <AssignmentCard assignment={assignment} />

      <div
        className="card shadow-sm mt-3"
        style={{
          height: "70vh",
        }}
      >
        {/* ============================================
            CHAT BODY
        ============================================ */}

        <div
          className="card-body overflow-auto"
          style={{
            background: "#f7f7f7",
          }}
        >
          {messages.length === 0 && (
            <div className="text-center text-muted py-5">No messages yet.</div>
          )}

          {messages.map((msg, index) => {
            const isFakeMessage = msg.senderType === "fake";

            /*
             * Try to get the moderator name from
             * whichever sender structure your API returns.
             */
            const moderatorName =
              msg.moderator?.fullName || msg.moderator?.username || "Moderator";

            return (
              <Fragment key={msg._id || `message-${index}`}>
                {index === 0 && messages.length > 0 && (
                  <div className="text-center mb-3">
                    <small className="text-muted">Conversation</small>
                  </div>
                )}

                <div
                  className={`d-flex mb-3 ${
                    isFakeMessage
                      ? "justify-content-end"
                      : "justify-content-start"
                  }`}
                >
                  <div
                    className={`p-3 rounded shadow-sm ${
                      isFakeMessage ? "bg-dark text-white" : "bg-white"
                    }`}
                    style={{
                      maxWidth: "70%",
                    }}
                  >
                    <div>{msg.message}</div>
                    {msg.image && (
                      <img
                        src={msg.image}
                        alt="Chat attachment"
                        className="img-fluid rounded mt-2"
                        style={{ maxHeight: "240px" }}
                      />
                    )}

                    {/* =================================
                        MODERATOR NAME + TIME
                    ================================= */}

                    <div
                      className={`d-flex justify-content-end align-items-center gap-2 mt-1 ${
                        isFakeMessage ? "text-light" : "text-muted"
                      }`}
                    >
                      {isFakeMessage && (
                        <small className="fw-semibold">{moderatorName}</small>
                      )}

                      <small>
                        {msg.createdAt
                          ? new Date(msg.createdAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : ""}
                      </small>
                    </div>
                  </div>
                </div>
              </Fragment>
            );
          })}

          {/* ============================================
              AUTO SCROLL TARGET
          ============================================ */}

          <div ref={messagesEndRef} />
        </div>

        {/* ============================================
            MESSAGE COMPOSER
        ============================================ */}

        <div className="card-footer bg-white">
          <MessageComposer
            onSendMessage={handleSendMessage}
            isSubmitting={isSubmitting}
            isDisabled={isWaitingForReply}
          />
        </div>
      </div>
    </div>
  );
};

export default MessagesPage;
