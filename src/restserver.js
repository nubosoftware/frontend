"use strict";

var net = require('net');
var tls = require('tls');
var url = require("url");
var querystring = require("querystring");
var async = require("async");
var fs = require("fs");
var restify = require("restify");
var cluster = require("cluster");
var websocket = require('websocket');

var Common = require('./common.js');
var kek = require('./kek.js');
var logger = Common.logger;

//================= requires =================================
var SendEmailForUnknownJobTitle;
var ThreadedLogger;
var Notifications;
var SmsNotification;
var internalRequests;
var checkStreamFile;
var filterModule;
var parametersMap;
var activatePost;
var mgmtPublicRegistration;
var guacHandler;
const validate = require('validate.js');
const guacTunnel = require('./guacTunnel');
const GuacGateway = require('./guacGateway');
const guacWebSocketGateway = require ('./guacWebSocketGateway');
const plugins = require('./plugins');




var filterObj;
var serverAtExitProcess = false;

var mainFunction = function(err, firstTimeLoad) {
    if (err) {
        console.log("Fatal Error: " + err);
        Common.quit();
        return;
    }

    if (!firstTimeLoad) // execute the following code only in the first time
        return;

    logger = Common.logger;

    loadRequires();

    var WebSocketServer = websocket.server;

    // Handle new WebSocket client
    var new_client = function(client, clientAddr, resourceURL) {
        var logger = new ThreadedLogger();
        var log;
        log = function(msg) {
            logger.info(' ' + clientAddr + ': ' + msg);
        };
        log('WebSocket connection');
        log('Version ' + client.protocolVersion + ', subprotocol: ' + client.protocol);

        var target_port = resourceURL.query.port;
        var target_host = resourceURL.query.gateway;
        var target_isSSL = resourceURL.query.isSSL;

        if (Common.webSocketGatewayHostMap) {
            var newtarget = Common.webSocketGatewayHostMap[target_host];
            if (newtarget && newtarget !== "") {
                logger.info("Map target host " + target_host + " to " + newtarget);
                var urlObj = url.parse(newtarget);
                if (urlObj.protocol === "ssl:") {
                    target_isSSL = "true";
                } else {
                    target_isSSL = "valse";
                }
                target_port = urlObj.port;
                target_host = urlObj.hostname;
            }
        }

        var target;

        if (target_isSSL == "true") {
            logger.info("Try connection with SSL to " + target_host + ":" + target_port);
            target = tls.connect({port: target_port, host: target_host, servername: target_host}, function() {
                log('connected to ssl target');
            });
        } else {
            logger.info("Try connection to " + target_host + ":" + target_port);
            target = net.createConnection(target_port, target_host, function() {
                log('connected to non-ssl target');
            });
        }
        target.on('data', function(data) {
            // log("sending message: " + data);
            try {
                // if (client.protocol === 'base64') {
                // client.send(new Buffer(data).toString('base64'));
                // } else {
                // client.send(data,{binary: true});
                client.sendBytes(data);
                // }
            } catch (e) {
                log("Client closed, cleaning up target");
                target.end();
            }
        });
        target.on('end', function() {
            log('target disconnected');
        });
        target.on('error', function(err) {
            log('target error: ' + err);
        });
        target.on('close', function(err) {
            log('target closed');
            client.close();
        });
        client.on('message', function(msg) {
            // log('got message: ' + msg);
            // if (client.protocol === 'base64') {
            // target.write(new Buffer(msg, 'base64'));
            // } else {
            target.write(msg.binaryData, 'binary');
            // }
        });
        client.on('close', function(code, reason) {
            log('WebSocket client disconnected: ' + code + ' [' + reason + ']');
            target.end();
        });
        client.on('error', function(a) {
            log('WebSocket client error: ' + a);
            target.end();
        });
    };

    var webSocketRequest = function(request) {
        //logger.info("websocket request: " + JSON.stringify(request.resourceURL, null, 2));
        if (request.resourceURL.pathname === "/gatewayProxy") {
            var connection = request.accept('binary', request.origin);

            if (request.resourceURL.query.playbackMode == "Y") {
                SendPlayback.sendPlayback(connection, request.origin, request.resourceURL);
            } else {
                new_client(connection, request.origin, request.resourceURL);
            }
            return;
        }
        if (request.resourceURL.pathname === "/guacWebSocket") {
            // send to gucamole websocket implementation
            let guacWebSocketHandler = new guacWebSocketGateway();
            guacWebSocketHandler.doWebSocketConnect(request);
            return;
        }

        // if unrecognized request
        request.reject();
        logger.info("Invalid gatewayProxy connection");
        return;




    };

    var initPortListener = function(listenOptions, callback) {
        let listenAddress;
        if (typeof listenOptions === 'string' || listenOptions instanceof String) {
            listenAddress = listenOptions;
            listenOptions = {
                address: listenAddress,
                api: false,
                client: true,
                requestCert: false
            }
        } else {
            listenAddress = listenOptions.address;
        }
        async.waterfall(
            [
                function(callback) {
                    var urlObj = url.parse(listenAddress);
                    // logger.info("protocol: "+urlObj.protocol+", hostname:"+urlObj.hostname+", port: "+urlObj.port);
                    var isSSL = urlObj.protocol === "https:";
                    var port = urlObj.port;
                    if (!port)
                        port = (isSSL ? 443 : 80);
                    var host = urlObj.hostname;
                    callback(null, host, port, isSSL);
                },
                function(host, port, isSSL, callback) {
                    if (isSSL) {
                        readCerts(function(err, opts) {
                            if (err) {
                                callback(err);
                                return;
                            } else {
                                if (listenOptions.requestCert) {
                                    opts.requestCert = true;
                                    //opts.rejectUnauthorized= false;
                                }
                                if (Common.httpsServerOptions) {
                                    let newOpts =  {
                                        httpsServerOptions : {
                                            ...opts,
                                            ...Common.httpsServerOptions,
                                        }
                                    }
                                    if (newOpts.httpsServerOptions.certificate && !newOpts.httpsServerOptions.cert) {
                                        newOpts.httpsServerOptions.cert = newOpts.httpsServerOptions.certificate
                                        delete newOpts.certificate;
                                    }
                                    opts = newOpts;
                                    logger.info("Using httpsServerOptions ");
                                }
                                callback(null, host, port, opts );
                            }
                        });
                    } else {
                        callback(null, host, port, null);
                    }
                },
                function(host, port, server_options, callback) {
                    // logger.info(`Creating server for ${host}:${port}, server_options: ${JSON.stringify(server_options, null, 2)}`);
                    var myserver = restify.createServer(server_options);
                    // const https = require("https");
                    // myserver.server = https.createServer(server_options);
                    buildServerObject(myserver,listenOptions);
                    myserver.listen(port, host, function() {
                        logger.info(myserver.name + ' listening at ' + myserver.url);
                        callback(null);
                    });
                    var closeListener = function(callback) {
                        myserver.close(callback);
                    };
                    Common.exitJobs.push(closeListener);
                    var wsServer = new WebSocketServer({
                        httpServer: myserver,
                        autoAcceptConnections: false
                    });

                    wsServer.on('request', webSocketRequest);
                }
            ],
            function(err) {
                if (err) {
                    logger.error("Cannot open listener for " + listenAddress + ", err: " + err);
                }
                if (typeof callback === "function") callback(err);
            }
        );
    };
    var readCerts = function(callback) {
        if (!Common.sslCerts) {
            Common.sslCerts = {
                key: "../cert/server.key",
                certificate: "../cert/server.cert",
                //ca: "../cert/root.crt" // "./clientCerts/ca_cert.pem"
            };
        }
        //console.log("Common.sslCerts: " + JSON.stringify(Common.sslCerts));
        if (!Common.sslCerts || !Common.sslCerts.certificate || !Common.sslCerts.key) return callback("bad parameter Common.sslCerts");
        var sslCerts = {
            //httpsServerOptions: {}
        };
        //logger.info("readCerts. Common.sslCerts: " + JSON.stringify(Common.sslCerts, null, 2));
        async.forEachOf(
            Common.sslCerts,
            function(item, key, callback) {
                if (typeof item === 'string' && (item.startsWith(".") || item.startsWith("/"))) {
                    // item is a file name
                    logger.info(`readCerts. Reading ${key} from file ${item}`);
                    
                    // Use KEK framework for private key files, regular fs for others
                    if (key === 'key') {
                        // This is a private key file - use KEK framework
                        kek.readPrivateKey(item).then(function(keyContent) {
                            sslCerts[key] = Buffer.from(keyContent, 'utf8');
                            callback();
                        }).catch(function(err) {
                            logger.error("Cannot read " + item + " private key file, err: " + err);
                            callback();
                        });
                    } else {
                        // This is not a private key (certificate, ca, etc.) - use regular fs
                        fs.readFile(item, function(err, data) {
                            if (err) {
                                logger.error("Cannot read " + item + " file, err: " + err);
                            } else {
                                sslCerts[key] = data;
                            }
                            callback();
                        });
                    }
                } else {
                    // item is not a file name
                    logger.info(`readCerts. ${key}: ${JSON.stringify(item,null,2)}.`);
                    sslCerts[key] = item;
                    callback();
                }
            },
            function(err) {
                //logger.info("readCerts. httpsServerOptions: " + JSON.stringify(sslCerts.httpsServerOptions, null, 2));
                callback(err, sslCerts);
                /*secureCtx = tls.createSecureContext(sslCerts);
                logger.info("secureCtx loaded");
                if (callback) {
                    let opts = {
                        SNICallback: (servername, cb) => {
                            logger.info(`SNICallback. servername: ${servername}`)
                            cb(null, secureCtx);
                        }
                    };
                    callback(err, opts);
                }*/
            }
        );
    };


    var refreshTTLService = mgmtPublicRegistration.refreshTTLService();

    async.series([
        function(callback) {
            if (cluster.isMaster) {
                mgmtPublicRegistration.register(function(err){
                    if(err){
                        return callback(err);
                    }
                    refreshTTLService.start();
                    return callback(null);
                });
            } else {
                return callback(null);
            }
        },
        function(callback) {

            var permittedMode = Common.parametersMapPermittedMode ? Common.parametersMapPermittedMode : false;

            var filterOpts = {
                // the filter logs req.url and the failing parameter names: never let an
                // entraIdToken reach the log. For /activate, sendParametersBadRequest logs a
                // safe line instead.
                loge: function(msg) {
                    msg = String(msg);
                    var m = /^url (\S+) cannot/.exec(msg);
                    if (m && isActivatePath(url.parse(m[1]).pathname)) {
                        return;
                    }
                    logger.error(msg.replace(/\S*\?\S*/g, internalRequests.redactUrl));
                },
                mode: filterModule.mode.URL,
                permittedMode: permittedMode,
                badRequestHandler: sendParametersBadRequest
            };
            const validate = require('validate.js');
            filterObj = new filterModule.filter(parametersMap.rules, filterOpts,validate);
            return callback(null);
        },
        function(callback) {
            async.each(
                Common.listenAddresses,
                initPortListener,
                callback
            );
        },
        function(callback) {
            if (Common.username) {
                require('child_process').execFile("/usr/bin/id", [Common.username], function(error, stdout, stderr) {
                    if (error) {
                        logger.error("Cannot get uid/gid of " + Common.username + "\nstderr:\n" + stderr + "\nerr:\n" + error);
                        callback(err);
                    } else {
                        var obj = /uid=(\d+)\(\w+\) gid=(\d+).+/.exec(stdout);
                        if (obj === null) {
                            return callback("Cannot get uid/gid of " + Common.username + " bad input: " + stdout);
                        } else {
                            logger.info("Run as " + obj[1] + ":" + obj[2]);
                            process.setgid(Number(obj[2]));
                            process.setuid(Number(obj[1]));
                            return callback(null);
                        }
                    }
                });
            } else {
                logger.warn("Run as root");
                return callback(null);
            }
        }
    ], function(err) {
        if(err){
            logger.error("restserver: " + err);
            process.exit(1);
        }

        logger.info("restserver: started");
    });

    if (cluster.isMaster) {
        process.on('SIGINT', function() {
            if (serverAtExitProcess) {
                return;
            } else {
                serverAtExitProcess = true;
            }

            logger.info("restserver: caught interrupt signal");

            async.series([
                function(callback) {
                    refreshTTLService.stop(callback);
                },
                function(callback) {
                    mgmtPublicRegistration.unregister(callback);
                }
            ], function(err) {
                if (err) {
                    logger.error("restserver: " + err);
                    process.exit(1);
                }

                logger.info("restserver: exited");
                process.exit(0);
            })
        });
    }
};



function downloadFunc(req, res, next) {

    var dtype = req.params.dtype;
    var destURL = Common.urlToAPK;
    if (dtype === "IOS1")
        destURL = Common.urlToIOS1;
    else if (dtype === "IOS2") {
        var qs = querystring.stringify({
            url: Common.urlToIOS2
        });
        destURL = "itms-services://?action=download-manifest&amp;;;;" + qs;
    }

    res.send(303, "Moved",{
        Location: destURL
    });
}

function debugFunc(req, res, next) {
    // return false;
    var debugTimeout = req.params.debugTimeout;
    if (debugTimeout === 'Y') {
        logger.info("Debug timeout....");
        return false;
        // stop chain to test timeout. http will never return response....
    }
    var debugErr = req.params.debugErr;
    if (debugErr === 'Y') {
        console.log("Before mytestvar: " + debugErr);
    }
    return next();
}

function nocache(req, res, next) {
    if (!req.headers['range']) {
        res.header('Cache-Control', 'private, no-cache, no-store, must-revalidate');
        res.header('Expires', '-1');
        res.header('Pragma', 'no-cache');
    }
    next();
}



function yescache(req, res, next) {
    res.removeHeader('Cache-Control');
    res.removeHeader('Expires');
    res.removeHeader('Pragma');
    next();
}

function isActivatePath(pathname) {
    return require('path').posix.resolve(pathname || '/') === '/activate';
}

function sendParametersBadRequest(req, res, next, checkRes) {
    logParametersFailure(req, checkRes);
    const errMessage = Common.customWebErrors["BadRequest"] || "Bad request";
    res.send(400, errMessage, {
        "Content-Type": "text/plain",
        "Transfer-Encoding": ""
    });
}

function logParametersFailure(req, checkRes) {
    var pathname = url.parse(req.url).pathname;
    if (isActivatePath(pathname)) {
        // may carry an Entra ID token (POST body, or a rejected query): log the path and the
        // failing whitelisted field names only. Names of non-whitelisted fields are client
        // text, so they are not logged.
        var fields = (checkRes && typeof checkRes === 'object') ? Object.keys(checkRes).filter(function(name) {
            return parametersMap.activateRuleFields.indexOf(name) !== -1;
        }).map(activatePost.logFieldName) : [];
        logger.info(`Parameters validation failed for ${req.method} ${pathname}, fields: ${fields.join(', ') || '-'}`);
    } else {
        logger.info(`Parameters validation failed for ${internalRequests.redactUrl(req.url)}, reason: ${JSON.stringify(checkRes)}`);
    }
}

// GET /activate requires email, deviceid and signature (the shared /activate whitelist has them
// optional because POST /activate carries them in the body). Like the filter, permitted mode
// (parametersMapPermittedMode) only logs the failure and lets the request through.
function checkActivateGetParams(req, res, next) {
    var checkRes = validate(req.query || {}, parametersMap.activateGetRequiredConstraints);
    if (checkRes) {
        if (Common.parametersMapPermittedMode) {
            logParametersFailure(req, checkRes);
            next();
            return;
        }
        sendParametersBadRequest(req, res, next, checkRes);
        return;
    }
    next();
}

//wrapper for old client
function filterObjUseHandlerWrapper(req, res, next) {
    var urlObj = url.parse(req.url);
    var pathname = urlObj.pathname;

    if ((pathname.indexOf("/html/player/extres/") === 0) || (pathname.indexOf("//html/player/extres/") === 0)) {
        next();
    } else {
        //logger.info("pathname: "+pathname);
        filterObj.useHandler(req, res, next);
    }
}


function buildServerObject(server,listenOptions) {
    /*
    listenOptions = {
                address: listenAddress,
                api: false,
                client: true,
                webclient: true
            }
    */
    server.on('uncaughtException', function(request, response, route, error) {
        logger.error("Exception in http server: " + (error && error.stack || error));
        response.send(error);
        return true;
    });
    server.on('after', internalRequests.auditLogger );
    server.use(Common.restify.plugins.queryParser({ mapParams: true }));
    
    server.use(filterObjUseHandlerWrapper);
    server.use(function(req, res, next) {
        //logger.info(`url: ${req.url}, host: ${req.headers.host}`);
        if (Common.permittedHosts) {
            if (!Common.permittedHosts.includes(req.headers.host)) {
                logger.info(`Access for not permitted host: ${req.headers.host}`);
                res.writeHead(401, {
                    "Content-Type": "text/plain"
                });
                res.end("401 Access Denied\n");
                return;
            }
        }
        req.realIP = (Common.proxyClientIpHeader && req.headers[Common.proxyClientIpHeader]) || req.socket.remoteAddress || req.connection.remoteAddress;
        if (req.realIP.substr(0, 7) == "::ffff:") {
            req.realIP = req.realIP.substr(7)
          }
        next();

    });
    // server.use(debugFunc);

    // server.use(accesslogger);

    server.use(nocache);
    /*if (Common.allowedOrigns && Common.allowedOrigns.length > 0) {
        const corsMiddleware = require('restify-cors-middleware');
        const cors = corsMiddleware({
            origins: Common.allowedOrigns,
          });

          server.pre(cors.preflight);
          server.use(cors.actual);
          //logger.info("Added CORS with allowedOrigns: "+Common.allowedOrigns);
    }*/


    // --------------------------------------------------------------------------------------------

    if (listenOptions.client) {
        // depreacted
        if (!Common.withService) {
            server.get('/sendEmailForUnknownJobTitle', SendEmailForUnknownJobTitle.func);
        }
        //--------------------------------------------------------------------------------------------

        server.get('/checkFidoAuth', internalRequests.forwardGetRequest);
        server.post('/checkFidoAuth', internalRequests.forwardPostRequest);
        server.get('/reregisterFidoAuth', internalRequests.forwardGetRequest);
        server.post('/reregisterFidoAuth', internalRequests.forwardPostRequest);
        server.get('/getFidoFacets', internalRequests.forwardGetRequest);
        /*server.post('/interfDeviceBiz/processRequest.do', internalRequests.forwardPostRequest);
        server.post('/fido/deviceUaf/processUafRequest.do', internalRequests.forwardPostRequest);
        server.post('/fido/deviceUaf/processUafResponse.do', internalRequests.forwardPostRequest);
        server.get('/fido/deviceUaf/trustedFacets.do', internalRequests.forwardGetRequest);*/
        server.get('/checkOtpAuth', internalRequests.forwardGetRequest);
        server.get('/resendOtpCode', internalRequests.forwardGetRequest);
        server.get('/getClientConf', internalRequests.forwardGetRequest);
        server.get('/recheckValidate', internalRequests.forwardGetRequest);
        server.get('/authenticateUser', internalRequests.forwardGetRequest);
        server.get('/checkPasscode', internalRequests.forwardGetRequest);
        server.get('/checkBiometric', internalRequests.forwardGetRequest);
        server.get('/setPasscode', internalRequests.forwardGetRequest);
        server.get('/resetPasscode', internalRequests.forwardGetRequest);
        server.get('/activate', checkActivateGetParams, internalRequests.checkServerAndForwardGetRequest);
        // Microsoft Entra ID app sign-in: entraIdToken only in the POST body (never in a URL)
        server.post('/activate', activatePost.func);
        server.get('/validate', internalRequests.checkServerAndForwardGetRequest);
        server.post('/validate', internalRequests.forwardPostRequest);
        server.get('/notificationPolling', internalRequests.forwardGetRequest);
        server.get('/resendUnlockPasswordLink', internalRequests.forwardGetRequest);
        // server.get('/activationLink', internalRequests.forwardGetRequest);
        server.get('/activationLink', internalRequests.forwardActivationLink);
        server.get('/resetPasscodeLink', internalRequests.forwardResetPasscodeLink);
        server.get('/unlockPassword', internalRequests.forwardUnlockPasscodeLink);
        server.get('/startsession', internalRequests.forwardGetRequest);
        server.post('/startsession', internalRequests.forwardPostRequest);
        server.get('/logoutUser', internalRequests.forwardGetRequest);
        server.get('/closeOtherSessions', internalRequests.forwardGetRequest);
        server.get('/declineCall', internalRequests.forwardGetRequest);
        server.get('/getResource', internalRequests.forwardGetRequest);

        server.get('/getResourceListByDevice', internalRequests.forwardGetRequest);
        server.get('/html/player/common.js', require('./webCommon.js').getJS);
        server.get('/getWebCommon',require('./webCommon.js').getJSON);
        server.get('/download', downloadFunc);
        server.post('/file/uploadToSession', internalRequests.upload);
        server.post('/file/uploadToLoginToken', internalRequests.upload);
        server.post('/file/uploadDummyFile', internalRequests.upload);
        server.post('/file/uploadFileToLoginToken', internalRequests.upload);
        server.post('/receiveSMS', internalRequests.forwardPostRequest);
        server.get('/getAvailableNumbers', internalRequests.forwardGetRequest);
        server.get('/subscribeToNumber', internalRequests.forwardGetRequest);

         // src/restserver.js (modified)
        const bodyParser = restify.plugins.bodyParser(); // Get instance of the plugin

        server.post('/plugins/:pluginId', bodyParser, plugins.callPlugin);
        server.get('/plugins/:pluginId', bodyParser, plugins.callPlugin); // Usually not needed for GET
        server.put('/plugins/:pluginId', bodyParser, plugins.callPlugin);
        server.del('/plugins/:pluginId', bodyParser, plugins.callPlugin); // Usually not needed for DEL without body


        //guacamole proxy

        if (!guacHandler) {
            guacHandler = new GuacGateway();
        }

        server.post('/html/guac/tunnel', /*guacTunnel.tunnel*/ function (req,res,next) {
            guacHandler.handleTunnelRequest(req,res);
        });
        server.get('/html/guac/tunnel', /*guacTunnel.tunnel*/ function (req,res,next) {
            guacHandler.handleTunnelRequest(req,res);
        });


        if (Common.isHandlingMediaStreams) {
            server.get('/getStreamsFile', internalRequests.getStreamsFile);
            server.get('/checkStreamsFile', checkStreamFile.func);
        }
    }
    if (listenOptions.api) {
        server.get('/api/*', internalRequests.forwardPostRequest);
        server.post('/api/*', internalRequests.forwardPostRequest);
        server.put('/api/*', internalRequests.forwardPostRequest);
        server.del('/api/*', internalRequests.forwardPostRequest);
    }
    // Entra in-session SSO CRL: public, binary (DER) answer from management; forwardRequest streams it through
    server.get('/entra/crl/:file', internalRequests.forwardGetRequest);
    server.head('/entra/crl/:file', internalRequests.forwardGetRequest);
    // video redirect plugin playback URLs are opened by the native player on client devices
    // (forwardRequest passes Range headers through and streams 206 responses)
    server.get('/api/plugin/nubo-video-redirect/v/*', internalRequests.forwardGetRequest);
    server.head('/api/plugin/nubo-video-redirect/v/*', internalRequests.forwardGetRequest);
    server.get('/client/*', internalRequests.forwardPostRequest);
    server.post('/client/*', internalRequests.forwardPostRequest);
    server.put('/client/*', internalRequests.forwardPostRequest);
    server.del('/client/*', internalRequests.forwardPostRequest);


    // if Exchange is external to organization (like office 365) the notification will come from it
    if (Common.EWSServerURL) {
        server.post('/EWSListener', internalRequests.upload);
    }
    server.get('/SmsNotification/sendSmsNotificationFromRemoteServer', SmsNotification.sendSmsNotificationFromRemoteServer);
    server.get('/Notifications/sendNotificationFromRemoteServer', Notifications.sendNotificationFromRemoteServer);
    server.get('/Notifications/pushNotification', internalRequests.forwardGetRequest);
    server.post('/Notifications/pushNotification', internalRequests.forwardPostRequest);

    // server.opts('/.*/', optionsHandler);

    // function optionsHandler(req, res, next) {
    //     logger.info("optionsHandler..");
    //     if (!isPermittedUrl(req.url)) {
    //         logger.info("Access to " + req.url + " does not permitted XX");
    //         res.send(401, "Access denied", {
    //             "Content-Type": "application/json",
    //             "Transfer-Encoding": ""
    //         });
    //         return;
    //     }
    //     var allowHeaders = ['accept', 'cache-control', 'content-type', 'x-file-name', 'x-requested-with'];

    //     res.header('Access-Control-Allow-Headers', allowHeaders.join(', '));
    //     res.header('Access-Control-Allow-Methods', 'POST');
    //     return res.send(204);
    // }

    // var webclientfile = new nodestatic.Server('./', {
    //     cache: 10
    // });

    // var resourcesfile;
    // if (!Common.withService) {
    //     resourcesfile = new nodestatic.Server(Common.nfshomefolder, {
    //         cache: 10
    //     });
    // }


    var webclientfile = restify.plugins.serveStatic({
        directory: Common.rootDir,
        default: 'index.html'
    });
    var resourcesfile = restify.plugins.serveStatic({
        directory: Common.nfshomefolder,
        default: 'index.html'
    });
    var isPermittedUrl = function(url) {
        var match;
        if (!listenOptions.api) {
            // (-next): the old preview path, redirected to /html/admin/ (still refused here on non-API listeners)
            match = url.match('^.*/html/admin(-next)?(/|$)');
            if (match !== null) {
                return false;
            }
        }
        //if (!listenOptions.webclient) {
        //    match = url.match('^.*/html/player/(.*)');
        //    if (match !== null) {
        //        return false;
        //    }
        //}
        match = url.match('^.*/html/(.*)');
        if (match !== null) {
            return true;
        }

        match = url.match('^.*/favicon.ico');
        if (match !== null) {
            return true;
        }

        match = url.match('^.*/streams/(.*)');
        if (match !== null) {
            return true;
        }

        match = url.match('^.*/file/(.*)');
        if (match !== null) {
            return true;
        }

        match = url.match('^.*/fdroid/repo/(.*)');
        if (match !== null) {
            return true;
        }

        return false;
    };
    server.use(yescache);

    server.get("/appstore/*", internalRequests.forwardGetRequest );
    server.head("/appstore/*", internalRequests.forwardGetRequest );


    var sendNotPermitted = function(req, res, next) {
        logger.info("Access to " + req.url + " does not permitted");
        const errMessage = Common.customWebErrors["AccessDenied"] || "Access denied";
        res.send(401, errMessage, {
            "Content-Type": "text/plain",
            "Transfer-Encoding": ""
        });
    }

    if (!Common.serveAdminInFrontend) {
        server.get("/html/admin/*", (req, res, next) => {
            if (!isPermittedUrl(req.url)) {
                sendNotPermitted(req, res, next);
                return;
            }
            return internalRequests.forwardGetRequest(req,res,next);
        } );
        // the admin-next preview is gone (SysAid 13821 M6): old bookmarks go to /html/admin/ (#/... kept)
        const adminNextRedirect = require('./adminRedirect.js').adminNextRedirect(isPermittedUrl, sendNotPermitted);
        server.get("/html/admin-next", adminNextRedirect);
        server.get("/html/admin-next/*", adminNextRedirect);
    }

    server.get("/html/desktop/*", (req, res, next) => {
        if (!isPermittedUrl(req.url)) {
            sendNotPermitted(req, res, next);
            return;
        }
        return internalRequests.forwardGetRequest(req,res,next);
    } );

    // the web portal (SysAid 13793): served by management, like the desktop web client
    require('./portalRoutes.js').mountPortalRoutes(server, isPermittedUrl, sendNotPermitted, internalRequests.forwardGetRequest);

    server.get("/*", function(req, res, next) {
        if (!isPermittedUrl(req.url)) {
            sendNotPermitted(req, res, next);
            return;
        }

        var urlObj = url.parse(req.url);
        var pathname = urlObj.pathname;

        //handle apps resoureces
        if ( pathname.indexOf("/html/player/extres/") === 0 || pathname.indexOf("//html/player/extres/") === 0) {
            logger.info(`Service url: ${req.url} via resourcesfile`);
            resourcesfile(req, res, next);


            // resourcesfile.serve(req, res, function(err, result) {
            //     if (err) {
            //         logger.error("Error serving " + req.url + " - " + err.message);
            //         res.send(404, "Not found", {
            //             "Content-Type": "application/json",
            //             "Transfer-Encoding": ""
            //         });
            //         internalRequests.addMissingResource(req.url);
            //         return;
            //     } else {

            //         internalRequests.updateUserConnectionStatics(req.params.deviceName, req.params.resolution, pathname);
            //     }
            // });
            //handle web client resources
        } else {
            //logger.info(`Service url: ${req.url} via webclientfile`);
            webclientfile(req, res, next);
            // webclientfile.serve(req, res, function(err, result) {
            //     if (err) { // There was an error serving the file
            //         logger.error("Error serving " + req.url + " - " + err.message);
            //         res.send(404, "Not found", {
            //             "Content-Type": "application/json",
            //             "Transfer-Encoding": ""
            //         });
            //         internalRequests.addMissingResource(req.url);
            //         return;
            //     } else {
            //         if (!Common.withService) {
            //             internalRequests.updateUserConnectionStatics(req.params.deviceName, req.params.resolution, pathname);
            //         }

            //     }
            // });
        }
    });


    server.on('restifyError', function (req, res, err, callback) {
        logger.info(`restifyError: ${internalRequests.redactUrl(req.url)}, err: ${err}`);

        res.header('Content-Type', 'text/plain');

        let errName = "InternalServerError";
        let errMessage = "Internal Server Error";
        if (Common.customWebErrors[err.name]) {
            errName = err.name;
            errMessage = Common.customWebErrors[err.name];
        }

        err.toJSON = function customToJSON() {
            return errMessage;
        };
        err.toString = function customToString() {
            return errMessage;
        };
        return callback();
    });
}

function loadRequires() {

    SendEmailForUnknownJobTitle = require('./sendEmailForUnknownJobTitle.js');
    ThreadedLogger = require('./ThreadedLogger.js');
    Notifications = require('./Notifications.js');
    SmsNotification = require('./SmsNotification.js');
    internalRequests = require('./internalRequests.js');
    filterModule = require('@nubosoftware/permission-parser');
    parametersMap = require("./parameters-map.js");
    activatePost = require("./activatePost.js");
    mgmtPublicRegistration = require("./mgmtPublicRegistration.js");
    checkStreamFile = require('./checkStreamFile.js');
}

Common.loadCallback = mainFunction;
if (module) {
    module.exports = { mainFunction: mainFunction };
}
