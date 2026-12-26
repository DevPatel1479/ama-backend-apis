const { db } = require("../config/firebase");
const { getCrmDb } = require("../config/crmFirebase");

// POST /raise-query
exports.raiseQuery = async (req, res) => {
  try {
    const { role, phone, query, name } = req.body;

    if (!role || !phone || !query) {
      return res.status(400).json({
        success: false,
        message: "role, phone, and query are required.",
      });
    }

    // Document ID format for app_clients

    // Fetch alloc_adv and alloc_adv_secondary
    const clientsRef = getCrmDb().collection("clients");
    const clientQuery = await clientsRef
      .where("phone", "==", phone) // <-- Filter by phone
      .limit(1)
      .get();

    if (clientQuery.empty) {
      return res.status(404).json({
        success: false,
        message: `Client not found with phone: ${phone}`,
      });
    }

    const clientDoc = clientQuery.docs[0];
    const clientData = clientDoc.data();
    const { alloc_adv, alloc_adv_secondary } = clientData;

    // Now proceed with adding query
    const parentDocId = `91${phone}`;
    const timestamp = Math.floor(Date.now() / 1000); // unix timestamp

    const userDocRef = db.collection("queries").doc(parentDocId);
    const newQueryRef = userDocRef.collection("userQueries").doc(); // generate id

    // Build payload with helpful metadata + alloc_adv info
    const queryData = {
      queryId: newQueryRef.id, // generated id
      role,
      phone: `91${phone}`,
      parentDocId,
      query,
      posted_by: name,
      submitted_at: timestamp,
      status: "pending",
      alloc_adv: alloc_adv || null,
      alloc_adv_secondary: alloc_adv_secondary || null,
    };

    // Mirror doc in top-level 'allQueries' with same id
    const allQueriesRef = db.collection("allQueries").doc(newQueryRef.id);

    // Use a batch to write both docs atomically
    const batch = db.batch();
    batch.set(newQueryRef, queryData); // subcollection doc
    batch.set(allQueriesRef, queryData); // top-level mirrored doc

    await batch.commit();

    return res.status(201).json({
      success: true,
      message: "Query submitted successfully.",
      data: queryData,
    });
  } catch (error) {
    console.error("Error in raiseQuery:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error.",
    });
  }
};

// GET /get-queries
// Accepts: role, phone, limit, lastSubmittedAt
// v1 takes a 10-digit phone, v2 takes it with the country code.
const createGetQueries = (toDocId) => async (req, res) => {
  try {
    const { role, phone, limit = 10, lastSubmittedAt, status } = req.query;
    const limitInt = Math.max(1, Math.min(100, parseInt(limit, 10) || 10)); // guard

    // One user's queries, or everyone's
    let baseQuery =
      role && phone
        ? db.collection("queries").doc(toDocId(phone)).collection("userQueries")
        : db.collection("allQueries");
    if (status) {
      baseQuery = baseQuery.where("status", "==", status);
    }
    baseQuery = baseQuery.orderBy("submitted_at", "desc");

    // One extra record shows whether there is another page.
    let pageQuery = baseQuery.limit(limitInt + 1);
    if (lastSubmittedAt) {
      pageQuery = pageQuery.startAfter(parseInt(lastSubmittedAt, 10));
    }
    const { docs: found } = await pageQuery.get();

    if (found.length === 0) {
      return res.status(200).json({
        success: true,
        message: "No queries found.",
        queries: [],
        nextPageCursor: null,
      });
    }

    const docs = found.slice(0, limitInt);
    const nextDoc = found[limitInt];
    let nextPageCursor = null;
    if (nextDoc) {
      // The next page starts after this time, so every query submitted in the
      // same second must be on this page, even if that makes it a bit longer.
      nextPageCursor = docs[docs.length - 1].data().submitted_at;
      if (nextDoc.data().submitted_at === nextPageCursor) {
        const sameSecond = await baseQuery
          .startAt(nextPageCursor)
          .endAt(nextPageCursor)
          .get();
        const included = new Set(docs.map((doc) => doc.id));
        docs.push(...sameSecond.docs.filter((doc) => !included.has(doc.id)));
      }
    }

    return res.status(200).json({
      success: true,
      message: "Queries fetched successfully.",
      queries: docs.map((doc) => ({
        id: doc.id,
        path: doc.ref.path,
        ...doc.data(),
      })),
      nextPageCursor,
    });
  } catch (error) {
    console.error("Error in getQueries:", error);
    // Firestore composite index note
    if (error && error.code && error.code === 9) {
      return res.status(500).json({
        success: false,
        message:
          "Firestore index required for this query (status + submitted_at). Create the composite index in Firebase console.",
      });
    }
    return res.status(500).json({
      success: false,
      message: "Internal server error.",
    });
  }
};

exports.getQueries = createGetQueries((phone) => `91${phone}`);
exports.getQueriesV2 = createGetQueries((phone) => `${phone}`);

exports.raiseQueryV2 = async (req, res) => {
  try {
    const { role, phone, query, name } = req.body;

    if (!role || !phone || !query) {
      return res.status(400).json({
        success: false,
        message: "role, phone, and query are required.",
      });
    }

    // Document ID format for app_clients

    // Fetch alloc_adv and alloc_adv_secondary
    const clientsRef = getCrmDb().collection("clients");
    const clientQuery = await clientsRef
      .where("phone", "==", phone) // <-- Filter by phone
      .limit(1)
      .get();

    if (clientQuery.empty) {
      return res.status(404).json({
        success: false,
        message: `Client not found with phone: ${phone}`,
      });
    }

    const clientDoc = clientQuery.docs[0];
    const clientData = clientDoc.data();
    const { alloc_adv, alloc_adv_secondary } = clientData;

    // Now proceed with adding query
    const parentDocId = `${phone}`;
    const timestamp = Math.floor(Date.now() / 1000); // unix timestamp

    const userDocRef = db.collection("queries").doc(parentDocId);
    const newQueryRef = userDocRef.collection("userQueries").doc(); // generate id

    // Build payload with helpful metadata + alloc_adv info
    const queryData = {
      queryId: newQueryRef.id, // generated id
      role,
      phone: `${phone}`,
      parentDocId,
      query,
      posted_by: name,
      submitted_at: timestamp,
      status: "pending",
      alloc_adv: alloc_adv || null,
      alloc_adv_secondary: alloc_adv_secondary || null,
    };

    // Mirror doc in top-level 'allQueries' with same id
    const allQueriesRef = db.collection("allQueries").doc(newQueryRef.id);

    // Use a batch to write both docs atomically
    const batch = db.batch();
    batch.set(newQueryRef, queryData); // subcollection doc
    batch.set(allQueriesRef, queryData); // top-level mirrored doc

    await batch.commit();

    return res.status(201).json({
      success: true,
      message: "Query submitted successfully.",
      data: queryData,
    });
  } catch (error) {
    console.error("Error in raiseQuery:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error.",
    });
  }
};
