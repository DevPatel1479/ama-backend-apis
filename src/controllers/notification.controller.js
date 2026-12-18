const { db, admin } = require("../config/firebase");
const {
  isDeletedUser,
  normalizeTenDigitPhone,
} = require("../utils/auth.token");

// exports.sendTopicNotification = async (req, res) => {
//   try {
//     const { user_id, topic, n_title, n_body, send_weekly } = req.body;

//     if (!user_id || !topic || !n_title || !n_body) {
//       return res.status(400).json({
//         success: false,
//         message: "user_id, topic, n_title and n_body are required",
//       });
//     }

//     // Extract role from user_id which is in format role_phone
//     // e.g. client_9876... -> role = 'client'

//     // let role = "";
//     // if (topic === "all_clients") {
//     //   role = "client";
//     // } else {
//     //   role = "advocate";
//     // }

//     // // Prevent writing/sending to admin role (optional)
//     // if (role === "admin") {
//     //   return res
//     //     .status(403)
//     //     .json({ success: false, message: "Sending to admin is not allowed" });
//     // }

//     const topics = Array.isArray(topic) ? topic : [topic];

//     // verify user exists (optional but good)
//     const userDoc = await db.collection("login_users").doc(user_id).get();
//     if (!userDoc.exists) {
//       return res
//         .status(404)
//         .json({ success: false, message: "User not found" });
//     }

//     // Send to topics via FCM
//     const messagePayload = {
//       notification: {
//         title: n_title,
//         body: n_body,
//       },
//     };

//     const sendPromises = topics.map(async (t) => {
//       const msg = { ...messagePayload, topic: t };
//       return admin.messaging().send(msg);
//     });

//     await Promise.all(sendPromises);

//     // Write notification record into Firestore under notifications/{role}/messages/{autoId}
//     // Use unix timestamp (seconds)
//     const unixTs = Math.floor(Date.now() / 1000);
//     const messageDoc = {
//       n_title,
//       n_body,
//       timestamp: unixTs, // numeric unix time in seconds
//       sent_by: user_id,
//       topics: topics,
//     };
//     const rolesToStore = [];
//     if (topics.includes("all_clients")) rolesToStore.push("client");
//     if (topics.includes("all_advocates")) rolesToStore.push("advocate");
//     if (topics.includes("all_users")) rolesToStore.push("user");

//     // // Path: notifications/{role}/messages
//     // await db
//     //   .collection("notifications")
//     //   .doc(role)
//     //   .collection("messages")
//     //   .add(messageDoc);
//     const storePromises = rolesToStore.map((role) =>
//       db
//         .collection("notifications")
//         .doc(role)
//         .collection("messages")
//         .add(messageDoc)
//     );
//     await Promise.all(storePromises);
//     return res.status(200).json({
//       success: true,
//       message: `Notification sent to topic(s): ${topics.join(", ")}`,
//     });
//   } catch (error) {
//     console.error("Error sending notification:", error);
//     return res.status(500).json({
//       success: false,
//       message: "Failed to send notification",
//       error: error.message,
//     });
//   }
// };

// ====== Version 2 =======

const DISPATCH_LOCKS_COLLECTION = "scheduled_notification_dispatches";
const DISPATCH_LOCK_TTL_MS = 120000;

function buildTopicMessagePayload(n_title, n_body) {
  return {
    notification: {
      title: n_title,
      body: n_body,
    },
    data: {
      click_action: "FLUTTER_NOTIFICATION_CLICK",
      title: n_title,
      body: n_body,
      has_new_notification: "true",
    },
    android: {
      notification: {
        sound: "default",
        priority: "high",
      },
    },
    apns: {
      headers: {
        "apns-priority": "10",
        "apns-push-type": "alert",
        "apns-topic": "com.ama.amaLegalSolutions", // update if needed
      },
      payload: {
        aps: {
          alert: {
            title: n_title,
            body: n_body,
          },
          sound: "default",
          badge: 1,
          "content-available": 1, // 👈 Needed for background delivery
        },
      },
    },
  };
}

function createSendTopicNotificationHandler({ getDb, getMessaging, nowMs = () => Date.now() }) {
  return async (req, res) => {
    let dispatchRef = null;
    let fcmDispatched = false;

    try {
      const { user_id, topic, n_title, n_body, send_weekly, scheduled_id } =
        req.body;

      if (!user_id || !topic || !n_title || !n_body) {
        return res.status(400).json({
          success: false,
          message: "user_id, topic, n_title and n_body are required",
        });
      }

      const firestore = getDb();
      const messaging = getMessaging();
      const topics = Array.isArray(topic) ? topic : [topic];
      const parts = String(user_id).split("_");
      const phone = parts[1];

      // Verify user exists (optional)
      const userDoc = await firestore
        .collection("login_users")
        .doc(`91${phone}`)
        .get();
      if (!userDoc.exists) {
        return res
          .status(404)
          .json({ success: false, message: "User not found" });
      }

      // Idempotency lock for scheduled jobs so retries/timeouts never double-send FCM
      let previouslyDispatchedTopics = [];
      const scheduledId =
        typeof scheduled_id === "string" ? scheduled_id.trim() : "";
      if (scheduledId) {
        dispatchRef = firestore
          .collection(DISPATCH_LOCKS_COLLECTION)
          .doc(scheduledId);

        const lockState = await firestore.runTransaction(async (tx) => {
          const snap = await tx.get(dispatchRef);
          const currentNow = nowMs();
          let alreadySentTopics = [];
          if (snap.exists) {
            const existing = snap.data() || {};
            if (existing.status === "sent" || existing.fcm_dispatched === true) {
              return { action: "already_sent" };
            }
            const startedAt =
              typeof existing.started_at_ms === "number"
                ? existing.started_at_ms
                : 0;
            if (
              existing.status === "dispatching" &&
              currentNow - startedAt < DISPATCH_LOCK_TTL_MS
            ) {
              return { action: "in_progress" };
            }
            if (Array.isArray(existing.dispatched_topics)) {
              alreadySentTopics = existing.dispatched_topics;
            }
          }

          tx.set(
            dispatchRef,
            {
              scheduled_id: scheduledId,
              status: "dispatching",
              fcm_dispatched: false,
              dispatched_topics: alreadySentTopics,
              started_at_ms: currentNow,
            },
            { merge: true },
          );
          return { action: "proceed", alreadySentTopics };
        });

        if (lockState.action === "already_sent") {
          return res.status(200).json({
            success: true,
            deduplicated: true,
            message: "Notification already dispatched for this scheduled job",
          });
        }
        if (lockState.action === "in_progress") {
          return res.status(409).json({
            success: false,
            message:
              "Notification dispatch already in progress for this scheduled job",
          });
        }
        previouslyDispatchedTopics = lockState.alreadySentTopics || [];
      }

      const phoneField = "GLOBAL";
      const messagePayload = buildTopicMessagePayload(n_title, n_body);
      const unixTs = Math.floor(nowMs() / 1000);
      const baseMessageDoc = {
        n_title,
        n_body,
        timestamp: unixTs,
        sent_by: user_id,
        topics,
        phone: phoneField,
        send_weekly: !!send_weekly,
      };

      const alreadySentSet = new Set(previouslyDispatchedTopics);
      const pendingTopics = topics.filter((t) => !alreadySentSet.has(t));
      const settled = await Promise.allSettled(
        pendingTopics.map((t) =>
          messaging.send({ ...messagePayload, topic: t }),
        ),
      );
      const newlySucceeded = [];
      let firstFailure = null;
      settled.forEach((result, idx) => {
        if (result.status === "fulfilled") {
          newlySucceeded.push(pendingTopics[idx]);
        } else if (!firstFailure) {
          firstFailure = result.reason;
        }
      });

      const allSucceededTopics = Array.from(
        new Set([...alreadySentSet, ...newlySucceeded]),
      );

      if (firstFailure) {
        if (dispatchRef) {
          await dispatchRef
            .set(
              {
                status: "failed",
                fcm_dispatched: false,
                dispatched_topics: allSucceededTopics,
                last_error: firstFailure?.message || String(firstFailure),
                failed_at_ms: nowMs(),
              },
              { merge: true },
            )
            .catch(() => {});
        }
        throw firstFailure;
      }

      fcmDispatched = true;

      if (dispatchRef) {
        await dispatchRef.set(
          {
            status: "sent",
            fcm_dispatched: true,
            dispatched_topics: allSucceededTopics,
            sent_at_ms: nowMs(),
          },
          { merge: true },
        );
      }

      if (send_weekly) {
        await firestore
          .collection("notifications")
          .doc("client")
          .collection("messages")
          .add({
            n_title,
            n_body,
            timestamp: unixTs,
            sent_by: user_id,
            phone: phoneField,
            topics,
            week_notification: true,
          });

        await firestore
          .collection("notification_history")
          .doc(`91${phone}`)
          .collection("messages")
          .add({
            ...baseMessageDoc,
            week_notification: true,
          });

        return res.status(200).json({
          success: true,
          message: `Weekly notification sent to topic(s): ${topics.join(", ")}`,
        });
      }

      const messageDoc = {
        n_title,
        n_body,
        timestamp: unixTs,
        sent_by: user_id,
        phone: phoneField,
        topics,
      };

      const rolesToStore = [];
      if (topics.includes("all_clients")) rolesToStore.push("client");
      if (topics.includes("all_advocates")) rolesToStore.push("advocate");
      if (topics.includes("all_users")) rolesToStore.push("user");
      if (topics.includes("all_legal_experts")) {
        rolesToStore.push("legal_expert");
      }

      const storePromises = rolesToStore.map((role) =>
        firestore
          .collection("notifications")
          .doc(role)
          .collection("messages")
          .add(messageDoc),
      );
      await Promise.all(storePromises);
      await firestore
        .collection("notification_history")
        .doc(`91${phone}`)
        .collection("messages")
        .add(baseMessageDoc);

      return res.status(200).json({
        success: true,
        message: `Notification sent to topic(s): ${topics.join(", ")}`,
      });
    } catch (error) {
      if (dispatchRef && !fcmDispatched) {
        await dispatchRef
          .set(
            {
              status: "failed",
              last_error: error.message,
              failed_at_ms: nowMs(),
            },
            { merge: true },
          )
          .catch(() => {});
      }
      console.error("Error sending notification:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to send notification",
        error: error.message,
      });
    }
  };
}

exports.createSendTopicNotificationHandler = createSendTopicNotificationHandler;
exports.sendTopicNotification = createSendTopicNotificationHandler({
  getDb: () => db,
  getMessaging: () => admin.messaging(),
});

/**
 * GET /notifications/:role
 * query params:
 *   pageSize (optional, default 20)
 *   startAfter (optional) -> unix timestamp (number) to be used as cursor; returns results AFTER this timestamp in descending order
 *
 * Response:
 * {
 *   success: true,
 *   data: [ { id, n_title, n_body, timestamp, sent_by, topics }, ... ],
 *   nextPageCursor: <timestamp|null>
 * }
 *
 * Example:
 * GET /notifications/client?pageSize=10&startAfter=1690000000
 */
// exports.getNotificationsByRole = async (req, res) => {
//   try {
//     const role = (req.params.role || "").toLowerCase();
//     if (!role) {
//       return res
//         .status(400)
//         .json({ success: false, message: "Role path param is required" });
//     }
//     if (role === "admin") {
//       return res.status(403).json({
//         success: false,
//         message: "Access to admin notifications denied",
//       });
//     }

//     const pageSize = parseInt(req.query.pageSize, 10) || 20;
//     const startAfter = req.query.startAfter
//       ? parseInt(req.query.startAfter, 10)
//       : null;

//     let queryRef = db
//       .collection("notifications")
//       .doc(role)
//       .collection("messages")
//       .orderBy("timestamp", "desc")
//       .limit(pageSize);

//     if (startAfter !== null && !Number.isNaN(startAfter)) {
//       // Since we ordered by timestamp descending, startAfter will skip items with timestamp >= supplied value.
//       // We want items after the cursor, so use startAfter(startAfter)
//       queryRef = queryRef.startAfter(startAfter);
//     }

//     const snap = await queryRef.get();

//     const results = [];
//     let lastTimestamp = null;
//     snap.forEach((doc) => {
//       const d = doc.data();
//       results.push({
//         id: doc.id,
//         n_title: d.n_title,
//         n_body: d.n_body,
//         timestamp: d.timestamp,
//         sent_by: d.sent_by || null,
//         topics: d.topics || [],
//       });
//       lastTimestamp = d.timestamp;
//     });

//     // If number of results equals pageSize, return lastTimestamp as nextPageCursor
//     const nextPageCursor = results.length === pageSize ? lastTimestamp : null;

//     return res.status(200).json({
//       success: true,
//       data: results,
//       nextPageCursor,
//     });
//   } catch (error) {
//     console.error("Error fetching notifications:", error);
//     return res.status(500).json({
//       success: false,
//       message: "Failed to fetch notifications",
//       error: error.message,
//     });
//   }
// };

exports.getNotificationsByRole = async (req, res) => {
  try {
    const role = (req.params.role || "").toLowerCase();
    if (!role) {
      return res
        .status(400)
        .json({ success: false, message: "Role path param is required" });
    }

    if (role === "admin") {
      return res.status(403).json({
        success: false,
        message: "Access to admin notifications denied",
      });
    }

    // 🟢 Read page & limit params
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 20;

    if (page < 1) {
      return res.status(400).json({
        success: false,
        message: "Page number must be greater than 0",
      });
    }

    // 🟢 Calculate offset
    const offset = (page - 1) * limit;

    // 🟢 Fetch all documents ordered by timestamp
    const messagesRef = db
      .collection("notifications")
      .doc(role)
      .collection("messages")
      .orderBy("timestamp", "desc");

    const snapshot = await messagesRef.get();

    if (snapshot.empty) {
      return res.status(200).json({
        success: true,
        data: [],
        message: "No notifications found",
        page,
        hasMore: false,
      });
    }

    // 🟢 Slice manually based on offset & limit
    const allDocs = snapshot.docs;
    const paginatedDocs = allDocs.slice(offset, offset + limit);

    const results = paginatedDocs.map((doc) => {
      const d = doc.data();
      return {
        id: doc.id,
        n_title: d.n_title,
        n_body: d.n_body,
        timestamp: d.timestamp,
        sent_by: d.sent_by || null,
        topics: d.topics || [],
      };
    });

    const totalDocs = allDocs.length;
    const totalPages = Math.ceil(totalDocs / limit);
    const hasMore = page < totalPages;

    return res.status(200).json({
      success: true,
      data: results,
      pagination: {
        currentPage: page,
        totalPages,
        totalDocs,
        hasMore,
        nextPage: hasMore ? page + 1 : null,
      },
    });
  } catch (error) {
    console.error("Error fetching notifications:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch notifications",
      error: error.message,
    });
  }
};

function parseTimestampToSec(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
  }
  if (value && typeof value.toMillis === "function") {
    const ms = value.toMillis();
    return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : null;
  }
  if (value && typeof value._seconds === "number" && Number.isFinite(value._seconds)) {
    return Math.floor(value._seconds);
  }
  if (value && typeof value.seconds === "number" && Number.isFinite(value.seconds)) {
    return Math.floor(value.seconds);
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (!Number.isNaN(parsed) && parsed > 0) {
      return Math.floor(parsed / 1000);
    }
  }
  return null;
}

function extractRegistrationTimestampSec(userData) {
  if (!userData || typeof userData !== "object") return null;
  const fromCreatedAt = parseTimestampToSec(userData.created_at);
  if (fromCreatedAt !== null) return fromCreatedAt;

  if (typeof userData.start_date === "string" && userData.start_date.trim()) {
    const parsed = Date.parse(userData.start_date.trim());
    if (!Number.isNaN(parsed) && parsed > 0) {
      return Math.floor(parsed / 1000);
    }
  }
  return null;
}

async function resolveUserRegisteredAtSec(firestore, rawPhone) {
  const trimmed = String(rawPhone || "").trim();
  if (!trimmed) return null;

  const cleanPhone = normalizeTenDigitPhone(trimmed);
  const candidateIds = Array.from(
    new Set(
      [
        cleanPhone ? `91${cleanPhone}` : "",
        cleanPhone || "",
        trimmed,
      ].filter(Boolean),
    ),
  );

  for (const docId of candidateIds) {
    const snap = await firestore.collection("login_users").doc(docId).get();
    if (snap.exists && !isDeletedUser(snap.data())) {
      return extractRegistrationTimestampSec(snap.data());
    }
  }

  return null;
}

function createGetNotificationsByRoleV2Handler(getDb) {
  return async (req, res) => {
    try {
      const role = (req.params.role || "").toLowerCase();
      const phone = req.query.phone;

      if (!role) {
        return res.status(400).json({
          success: false,
          message: "Role is required",
        });
      }

      if (!phone) {
        return res.status(400).json({
          success: false,
          message: "Phone is required",
        });
      }

      if (role === "admin") {
        return res.status(403).json({
          success: false,
          message: "Admin notifications blocked",
        });
      }

      const firestore = getDb();
      const limit = parseInt(req.query.limit, 10) || 10;
      const lastDocId = req.query.lastDocId || null;

      // Only show notifications created on or after the user's registration time
      const registeredAtSec = await resolveUserRegisteredAtSec(
        firestore,
        phone,
      );

      let queryRef = firestore
        .collection("notifications")
        .doc(role)
        .collection("messages")
        .where("phone", "in", ["GLOBAL", phone]);

      if (registeredAtSec !== null) {
        queryRef = queryRef.where("timestamp", ">=", registeredAtSec);
      }

      queryRef = queryRef.orderBy("timestamp", "desc").limit(limit);

      // Pagination cursor
      if (lastDocId) {
        const lastDoc = await firestore
          .collection("notifications")
          .doc(role)
          .collection("messages")
          .doc(lastDocId)
          .get();

        if (lastDoc.exists) {
          queryRef = queryRef.startAfter(lastDoc);
        }
      }

      const snapshot = await queryRef.get();

      if (snapshot.empty) {
        return res.status(200).json({
          success: true,
          data: [],
          lastDocId: null,
          hasMore: false,
        });
      }

      const results = snapshot.docs.map((doc) => {
        const d = doc.data();
        return {
          id: doc.id,
          title: d.n_title,
          body: d.n_body,
          timestamp: d.timestamp,
          sent_by: d.sent_by || null,
          topics: d.topics || [],
          phone: d.phone || "GLOBAL",
        };
      });

      const newLastDocId = snapshot.docs[snapshot.docs.length - 1]?.id || null;

      return res.status(200).json({
        success: true,
        data: results,
        lastDocId: newLastDocId,
        hasMore: snapshot.docs.length === limit,
      });
    } catch (error) {
      console.error("Notification fetch error:", error);
      return res.status(500).json({
        success: false,
        message: "Fetch failed",
        error: error.message,
      });
    }
  };
}

exports.extractRegistrationTimestampSec = extractRegistrationTimestampSec;
exports.createGetNotificationsByRoleV2Handler =
  createGetNotificationsByRoleV2Handler;
exports.getNotificationsByRoleV2 = createGetNotificationsByRoleV2Handler(
  () => db,
);


exports.getUserNotificationHistory = async (req, res) => {
  try {
    const { user_id } = req.params;
    const { pageSize = 10, lastTimestamp } = req.query;

    if (!user_id) {
      return res.status(400).json({
        success: false,
        message: "user_id is required",
      });
    }

    const pageLimit = parseInt(pageSize, 10);
    if (isNaN(pageLimit) || pageLimit <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid pageSize parameter",
      });
    }

    const parts = user_id.split("_");
    const phone = parts[1];

    const userMessagesRef = db
      .collection("notification_history")
      .doc(`91${phone}`)
      .collection("messages");

    let queryRef = userMessagesRef
      .orderBy("timestamp", "desc")
      .limit(pageLimit);

    // 👇 Proper pagination: use snapshot, not raw value
    if (lastTimestamp) {
      const lastDocSnapshot = await userMessagesRef
        .where("timestamp", "==", parseInt(lastTimestamp, 10))
        .limit(1)
        .get();

      if (!lastDocSnapshot.empty) {
        queryRef = queryRef.startAfter(lastDocSnapshot.docs[0]);
      }
    }

    const snapshot = await queryRef.get();

    if (snapshot.empty) {
      return res.status(200).json({
        success: true,
        data: [],
        nextCursor: null,
        message: "No more notifications found",
      });
    }

    const notifications = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));

    const lastVisibleDoc = snapshot.docs[snapshot.docs.length - 1];
    const nextCursor = lastVisibleDoc.data().timestamp;

    return res.status(200).json({
      success: true,
      count: notifications.length,
      nextCursor,
      data: notifications,
    });
  } catch (error) {
    console.error("🔥 Error fetching user notification history:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

exports.getLastOpenedNotificationTime = async (req, res) => {
  try {
    const { phone } = req.body;

    if (!phone) {
      return res.status(400).json({
        success: false,
        message: "Phone is required",
      });
    }

    const cleanPhone = normalizeTenDigitPhone(phone);
    if (!/^\d{10,15}$/.test(cleanPhone)) {
      return res.status(400).json({
        success: false,
        message: "Valid phone is required",
      });
    }

    const documentId = `91${cleanPhone}`;
    const userRef = db.collection("login_users").doc(documentId);
    const snap = await userRef.get();

    if (!snap.exists || isDeletedUser(snap.data())) {
      return res.status(200).json({
        success: true,
        lastOpenedNotificationTime: null,
      });
    }

    const data = snap.data();

    return res.status(200).json({
      success: true,
      lastOpenedNotificationTime: data.lastOpenedNotificationTime ?? null,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch last opened notification time",
    });
  }
};

function createMarkSeenHandlers(getDb) {
  async function updateMarkSeenField(req, res, fieldName) {
    try {
      const { phone } = req.body;

      if (!phone) {
        return res.status(400).json({
          success: false,
          message: "Phone is required",
        });
      }

      const cleanPhone = normalizeTenDigitPhone(phone);
      if (!/^\d{10,15}$/.test(cleanPhone)) {
        return res.status(400).json({
          success: false,
          message: "Valid phone is required",
        });
      }

      const documentId = `91${cleanPhone}`;
      const firestore = getDb();
      const userRef = firestore.collection("login_users").doc(documentId);
      const snap = await userRef.get();

      // Prevent creating broken partial "ghost" docs in login_users
      if (!snap.exists || isDeletedUser(snap.data())) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      const unixTs = Math.floor(Date.now() / 1000);
      await userRef.update({
        [fieldName]: unixTs,
      });

      return res.status(200).json({
        success: true,
        [fieldName]: unixTs,
      });
    } catch (error) {
      console.error(error);
      return res.status(500).json({
        success: false,
        message: "Failed to update last opened notification time",
      });
    }
  }

  return {
    updateLastOpenedNotificationTime: (req, res) =>
      updateMarkSeenField(req, res, "lastOpenedNotificationTime"),
    adminUpdateLastOpenedNotificationTime: (req, res) =>
      updateMarkSeenField(req, res, "adminLastOpenedNotificationTime"),
  };
}

const defaultMarkSeenHandlers = createMarkSeenHandlers(() => db);
exports.createMarkSeenHandlers = createMarkSeenHandlers;
exports.updateLastOpenedNotificationTime =
  defaultMarkSeenHandlers.updateLastOpenedNotificationTime;

exports.adminGetLastOpenedNotificationTime = async (req, res) => {
  try {
    const { phone } = req.body;

    if (!phone) {
      return res.status(400).json({
        success: false,
        message: "Phone is required",
      });
    }

    const cleanPhone = normalizeTenDigitPhone(phone);
    if (!/^\d{10,15}$/.test(cleanPhone)) {
      return res.status(400).json({
        success: false,
        message: "Valid phone is required",
      });
    }

    const documentId = `91${cleanPhone}`;
    const userRef = db.collection("login_users").doc(documentId);
    const snap = await userRef.get();

    if (!snap.exists || isDeletedUser(snap.data())) {
      return res.status(200).json({
        success: true,
        adminLastOpenedNotificationTime: null,
      });
    }

    const data = snap.data();

    return res.status(200).json({
      success: true,
      adminLastOpenedNotificationTime:
        data.adminLastOpenedNotificationTime ?? null,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch last opened notification time",
    });
  }
};

exports.adminUpdateLastOpenedNotificationTime =
  defaultMarkSeenHandlers.adminUpdateLastOpenedNotificationTime;

exports.sendTopicNotificationV2 = async (req, res) => {
  try {
    const { user_id, topic, n_title, n_body, send_weekly } = req.body;

    if (!user_id || !topic || !n_title || !n_body) {
      return res.status(400).json({
        success: false,
        message: "user_id, topic, n_title and n_body are required",
      });
    }

    const topics = Array.isArray(topic) ? topic : [topic];
    const parts = user_id.split("_");
    const phone = parts[1];

    // Verify user exists (optional)
    const userDoc = await db.collection("login_users").doc(`91${phone}`).get();
    if (!userDoc.exists) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }

    const messagePayload = {
      notification: {
        title: n_title,
        body: n_body,
      },
      data: {
        click_action: "FLUTTER_NOTIFICATION_CLICK",
      },
      android: {
        notification: {
          sound: "default",
          priority: "high",
        },
      },
      apns: {
        headers: {
          "apns-priority": "10",
          "apns-push-type": "alert",
          "apns-topic": "com.ama.amaLegalSolutions", // update if needed
        },
        payload: {
          aps: {
            alert: {
              title: n_title,
              body: n_body,
            },
            sound: "default",
            badge: 1,
            "content-available": 1, // 👈 Needed for background delivery
          },
        },
      },
    };
    const unixTs = Math.floor(Date.now() / 1000);
    const baseMessageDoc = {
      n_title,
      n_body,
      timestamp: unixTs,
      sent_by: user_id,
      topics,
      phone: "GLOBAL",
      send_weekly: !!send_weekly,
    };

    if (send_weekly) {
      const weekTopics = topics; // e.g., ["first_week", "third_week"]

      // Send notification once per topic
      const sendPromises = weekTopics.map((week) => {
        const msg = { ...messagePayload, topic: week };
        return admin.messaging().send(msg); // only 1 send per topic
      });

      // await Promise.all(sendPromises);

      // Store notification under 'client' role with week_notification: true
      const unixTs = Math.floor(Date.now() / 1000);
      const messageDoc = {
        n_title,
        n_body,
        timestamp: unixTs,
        sent_by: user_id,
        topics: weekTopics,
        week_notification: true,
      };
      await db
        .collection("notifications")
        .doc("client")
        .collection("messages")
        .add(messageDoc);

      await db
        .collection("notification_history")
        .doc(`91${phone}`)
        .collection("messages")
        .add({
          ...baseMessageDoc,
          week_notification: true,
        });

      return res.status(200).json({
        success: true,
        message: `Weekly notification sent to topic(s): ${weekTopics.join(
          ", ",
        )}`,
      });
    } else {
      // DEFAULT LOGIC (all_clients / all_advocates / all_users)
      const sendPromises = topics.map(async (t) => {
        const msg = { ...messagePayload, topic: t };
        return admin.messaging().send(msg);
      });
      // await Promise.all(sendPromises);

      const unixTs = Math.floor(Date.now() / 1000);
      const messageDoc = {
        n_title,
        n_body,
        timestamp: unixTs,
        sent_by: user_id,
        topics: topics,
      };

      const rolesToStore = [];
      if (topics.includes("all_clients")) rolesToStore.push("client");
      if (topics.includes("all_advocates")) rolesToStore.push("advocate");
      if (topics.includes("all_users")) rolesToStore.push("user");
      if (topics.includes("all_legal_experts"))
        rolesToStore.push("legal_expert");

      const storePromises = rolesToStore.map((role) =>
        db
          .collection("notifications")
          .doc(role)
          .collection("messages")
          .add(messageDoc),
      );
      await Promise.all(storePromises);
      await db
        .collection("notification_history")
        .doc(`91${phone}`)
        .collection("messages")
        .add(baseMessageDoc);
      return res.status(200).json({
        success: true,
        message: `Notification sent to topic(s): ${topics.join(", ")}`,
      });
    }
  } catch (error) {
    console.error("Error sending notification:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to send notification",
      error: error.message,
    });
  }
};

exports.getUserNotificationHistoryV2 = async (req, res) => {
  try {
    const { user_id } = req.params;
    const { pageSize = 10, lastTimestamp } = req.query;

    if (!user_id) {
      return res.status(400).json({
        success: false,
        message: "user_id is required",
      });
    }

    const pageLimit = parseInt(pageSize, 10);
    if (isNaN(pageLimit) || pageLimit <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid pageSize parameter",
      });
    }

    const parts = user_id.split("_");
    const phone = parts[1];

    const userMessagesRef = db
      .collection("notification_history")
      .doc(`${phone}`)
      .collection("messages");

    let queryRef = userMessagesRef
      .orderBy("timestamp", "desc")
      .limit(pageLimit);

    // 👇 Proper pagination: use snapshot, not raw value
    if (lastTimestamp) {
      const lastDocSnapshot = await userMessagesRef
        .where("timestamp", "==", parseInt(lastTimestamp, 10))
        .limit(1)
        .get();

      if (!lastDocSnapshot.empty) {
        queryRef = queryRef.startAfter(lastDocSnapshot.docs[0]);
      }
    }

    const snapshot = await queryRef.get();

    if (snapshot.empty) {
      return res.status(200).json({
        success: true,
        data: [],
        nextCursor: null,
        message: "No more notifications found",
      });
    }

    const notifications = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));

    const lastVisibleDoc = snapshot.docs[snapshot.docs.length - 1];
    const nextCursor = lastVisibleDoc.data().timestamp;

    return res.status(200).json({
      success: true,
      count: notifications.length,
      nextCursor,
      data: notifications,
    });
  } catch (error) {
    console.error("🔥 Error fetching user notification history:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};
