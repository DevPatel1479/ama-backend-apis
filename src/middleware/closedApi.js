// Put this in front of an API the app does not use, to switch it off:
//   router.post("/login/v2", closedApi, loginUserV2);
// To open the API again, remove `closedApi` from that line.
//
// The log shows which closed APIs are still being called. It uses the route
// pattern, not the real address, so phone numbers are never logged.
module.exports = function closedApi(req, res) {
  console.warn(`Closed API called: ${req.method} ${req.baseUrl}${req.route.path}`);
  return res.status(410).json({
    success: false,
    message: "This API is no longer available.",
  });
};
