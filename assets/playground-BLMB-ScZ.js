import"./styles-Dgw4Prha.js";import{t as e}from"./react-BsTmKYot.js";import{t}from"./client-DeGtFyQz.js";import{a as n,c as r,l as i,o as a,r as o,s,t as c}from"./pTokens-BKL8DA_4.js";import{t as l}from"./jsx-runtime-CDeO8eVo.js";var u=e(),d=t(),f=Object.assign({"../demos/bank/PSpec/BankBalanceCorrect.p":`// Bank withdrawals: clients ask the server to debit accounts. The database owns the
// balances. The abstract-server test intentionally violates the minimum balance rule.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

// This file defines two P specifications BankBalanceIsAlwaysCorrect (safety property):
// BankBalanceIsAlwaysCorrect checks the global invariant that the account-balance
// communicated to the client by the bank is always correct and the bank never removes more
// money from the account than that withdrawn by the client! Also, if the bank denies a
// withdraw request then it is only because the withdrawal would reduce the account balance
// to below 10. GuaranteedWithDrawProgress (liveness property): GuaranteedWithDrawProgress
// checks the liveness (or progress) property that all withdraw requests submitted by the
// client are eventually responded. Note: stating that "BankBalanceIsAlwaysCorrect checks
// that if the bank denies a withdraw request then the request would reduce the balance to
// below 10 (< 10)" is equivalent to state that "if there is enough money in the account -
// at least 10 (>= 10), then the request must not error". Hence, the two properties
// BankBalanceIsAlwaysCorrect and GuaranteedWithDrawProgress together ensure that every
// withdraw request if allowed will eventually succeed and the bank cannot block correct
// withdrawal requests.

// event: initialize the monitor with the initial account balances for all clients when the
// system starts
event Spec_BankBalanceIsAlwaysCorrect_Init: map[int, int];

// BankBalanceIsAlwaysCorrect checks the global invariant that the account balance
// communicated to the client by the bank is always correct and there is no error on the
// banks side with the implementation of the withdraw logic. For checking this property the
// spec machine observes the withdraw request (WithdrawRequest) and response
// (WithdrawResponse). - On receiving the WithdrawRequest, it adds the request in the
// pending-withdraws-map so that on receiving a response for this withdraw we can assert
// that the amount of money deducted from the account is same as what was requested by the
// client. - On receiving the WithdrawResponse, we look up the corresponding withdraw
// request and check that: the new account balance is correct and if the withdraw failed it
// is because the withdraw will make the account balance go below 10 dollars which is
// against the bank policies!
spec BankBalanceIsAlwaysCorrect observes WithdrawRequest,  WithdrawResponse, Spec_BankBalanceIsAlwaysCorrect_Init {
  // keep track of the bank balance for each client: map from accountId to bank balance.
  var bankBalance: map[int, int];
  // keep track of the pending withdraw requests that have not been responded yet.
  // map from reqId -> withdraw request
  var pendingWithDraws: map[int, WithdrawRequestData];

  start state Init {
    on Spec_BankBalanceIsAlwaysCorrect_Init goto WaitForWithDrawReqAndResp with (balance: map[int, int]){
      bankBalance = balance;
    }
  }

  state WaitForWithDrawReqAndResp {
    on WithdrawRequest do (request: WithdrawRequestData) {
      assert request.accountId in bankBalance,
      format ("Unknown accountId {0} in the withdraw request. Valid accountIds = {1}",
      request.accountId, keys(bankBalance));
      pendingWithDraws[request.requestId] = request;
    }

    on WithdrawResponse do (response: WithdrawResponseData) {
      assert response.accountId in bankBalance,
      format ("Unknown accountId {0} in the withdraw response!", response.accountId);
      assert response.requestId in pendingWithDraws,
      format ("Unknown requestId {0} in the withdraw response!", response.requestId);
      assert response.balance >= 10,
      "Bank balance in all accounts must always be greater than or equal to 10!!";

      if(response.status == WITHDRAW_SUCCESS) {
        assert response.balance == bankBalance[response.accountId] - pendingWithDraws[response.requestId].amount,
        format ("Bank balance for the account {0} is {1} and not the expected value {2}, Bank is lying!",
        response.accountId, response.balance, bankBalance[response.accountId] - pendingWithDraws[response.requestId].amount);
        // update the new account balance
        bankBalance[response.accountId] = response.balance;
      }

      else {
        // bank can only reject a request if it will drop the balance below 10
        assert bankBalance[response.accountId] - pendingWithDraws[response.requestId].amount < 10,
        format ("Bank must accept the withdraw request for {0}, bank balance is {1}!",
        pendingWithDraws[response.requestId].amount, bankBalance[response.accountId]);
        // if withdraw failed then the account balance must remain the same
        assert bankBalance[response.accountId] == response.balance,
        format ("Withdraw failed BUT the account balance changed! actual: {0}, bank said: {1}",
        bankBalance[response.accountId], response.balance);
      }
    }
  }
}

// GuaranteedWithDrawProgress checks the liveness (or progress) property that all withdraw
// requests submitted by the client are eventually responded.
spec GuaranteedWithDrawProgress observes WithdrawRequest, WithdrawResponse {
  // keep track of the pending withdraw requests
  var pendingWithdrawals: set[int];

  start state NopendingRequests {
    on WithdrawRequest goto PendingReqs with (request: WithdrawRequestData) {
      pendingWithdrawals += (request.requestId);
    }
  }

  hot state PendingReqs {
    on WithdrawResponse do (response: WithdrawResponseData) {
      assert response.requestId in pendingWithdrawals,
      format ("unexpected requestId: {0} received, expected one of {1}", response.requestId, pendingWithdrawals);
      pendingWithdrawals -= (response.requestId);
      if(sizeof(pendingWithdrawals) == 0) // all requests have been responded
      goto NopendingRequests;
    }

    on WithdrawRequest goto PendingReqs with (request: WithdrawRequestData){
      pendingWithdrawals += (request.requestId);
    }
  }
}
`,"../demos/bank/PSrc/AbstractBankServer.p":`// Bank withdrawals: clients ask the server to debit accounts. The database owns the
// balances. The abstract-server test intentionally violates the minimum balance rule.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// The AbstractBankServer provides an abstract implementation of the BankServer where it
// abstract away the interaction between the BankServer and Database. The
// AbstractBankServer machine is used to demonstrate how one can replace a complex
// component in P with its abstraction that hides a lot of its internal complexity. In this
// case, instead of storing the balance in a separate database the abstraction store the
// information locally and abstracts away the complexity of bank server interaction with
// the database. For the client, it still exposes the same interface/behavior. Hence, when
// checking the correctness of the client it doesnt matter whether we use BankServer or the
// AbstractBankServer

machine AbstractBankServer {
  // account balance: map from account-id to balance
  var balance: map[int, int];
  start state WaitForWithdrawRequests {
    entry (init_balance: map[int, int])
    {
      balance = init_balance;
    }

    on WithdrawRequest do (withdrawalRequest: WithdrawRequestData) {
      assert withdrawalRequest.accountId in balance, "Invalid accountId received in the withdraw request!";
      if(balance[withdrawalRequest.accountId] - withdrawalRequest.amount > 10) /* hint: bug */
      {
        balance[withdrawalRequest.accountId] = balance[withdrawalRequest.accountId] - withdrawalRequest.amount;
        send withdrawalRequest.source, WithdrawResponse,
        (status = WITHDRAW_SUCCESS, accountId = withdrawalRequest.accountId, balance = balance[withdrawalRequest.accountId], requestId = withdrawalRequest.requestId);
      }

      else {
        send withdrawalRequest.source, WithdrawResponse,
        (status = WITHDRAW_ERROR, accountId = withdrawalRequest.accountId, balance = balance[withdrawalRequest.accountId], requestId = withdrawalRequest.requestId);
      }
    }
  }
}
`,"../demos/bank/PSrc/Client.p":`// Bank withdrawals: clients ask the server to debit accounts. The database owns the
// balances. The abstract-server test intentionally violates the minimum balance rule.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

/* User Defined Types */

// payload type associated with the WithdrawRequest, where \`source\`: client sending the
// withdraw request,
// \`accountId\`: account to withdraw from, \`amount\`: amount to withdraw, and \`requestId\`: unique
// request Id associated with each request.
type WithdrawRequestData = (source: Client, accountId: int, amount: int, requestId:int);

// payload type associated with the WithdrawResponse, where \`status\`: response status (below),
// \`accountId\`: account withdrawn from, \`balance\`: bank balance after withdrawal, and
// \`requestId\`: request id for which this is the response.
type WithdrawResponseData = (status: WithdrawResponseStatus, accountId: int, balance: int, requestId: int);

// enum representing the response status for the withdraw request
enum WithdrawResponseStatus {
  WITHDRAW_SUCCESS,
  WITHDRAW_ERROR
}

// event: withdraw request (from client to bank server)
event WithdrawRequest : WithdrawRequestData;
// event: withdraw response (from bank server to client)
event WithdrawResponse: WithdrawResponseData;

machine Client {
  var server : BankServer;
  var accountId: int;
  var nextReqId : int;
  var numOfWithdrawOps: int;
  var currentBalance: int;

  start state Init {
    entry (input : (serv : BankServer, accountId: int, balance : int))
    {
      server = input.serv;
      currentBalance =  input.balance;
      accountId = input.accountId;
      // hacky: we would like request id's to be unique across all requests from clients
      nextReqId = accountId*100 + 1; // each client has a unique account id
      goto WithdrawMoney;
    }
  }

  state WithdrawMoney {
    entry {
      // If current balance is <= 10 then we need more deposits before any more withdrawal
      if(currentBalance <= 10)
      goto NoMoneyToWithDraw;

      // send withdraw request to the bank for a random amount between (1 to current balance + 1)
      send server, WithdrawRequest, (source = this, accountId = accountId, amount = WithdrawAmount(), requestId = nextReqId);
      nextReqId = nextReqId + 1;
    }

    on WithdrawResponse do (response: WithdrawResponseData) {
      // bank always ensures that a client has atleast 10 dollars in the account
      assert response.balance >= 10, "Bank balance must be greater than 10!!";
      if(response.status == WITHDRAW_SUCCESS) // withdraw succeeded
      {
        print format ("Withdrawal with requestId = {0} succeeded, new account balance = {1}", response.requestId, response.balance);
        currentBalance = response.balance;
      }

      else // withdraw failed
      {
        // if withdraw failed then the account balance must remain the same
        assert currentBalance == response.balance,
        format ("Withdraw failed BUT the account balance changed! client thinks: {0}, bank balance: {1}", currentBalance, response.balance);
        print format ("Withdrawal with requestId = {0} failed, account balance = {1}", response.requestId, response.balance);
      }

      if (currentBalance > 10)
      /* Hint 3: Reduce the number of times WithdrawAmount() is called by changing the above line to the following:
      if (currentBalance > 10 && nextReqId < (accountId*100 + 5))
      */
      {
        print format ("Still have account balance = {0}, lets try and withdraw more", currentBalance);
        goto WithdrawMoney;
      }
    }
  }

  // function that returns a random integer between (1 to current balance + 1)
  fun WithdrawAmount() : int {
    return choose(currentBalance) + 1;
    /* Hint 2: Reduce the number of choices by changing the above line to the following:
    return ((choose(5) * currentBalance) / 4) + 1;
    */
  }

  state NoMoneyToWithDraw {
    entry {
      // if I am here then the amount of money in my account should be exactly 10
      assert currentBalance == 10, "Hmm, I still have money that I can withdraw but I have reached NoMoneyToWithDraw state!";
      print format ("No Money to withdraw, waiting for more deposits!");
    }
  }
}
`,"../demos/bank/PSrc/ClientServerModules.p":`// Bank withdrawals: clients ask the server to debit accounts. The database owns the
// balances. The abstract-server test intentionally violates the minimum balance rule.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// Client module
module Client = {
  Client
}
;

// Bank module
module Bank = {
  BankServer, Database
}
;

// Abstract Bank Server module
module AbstractBank = {
  AbstractBankServer -> BankServer
}
;
`,"../demos/bank/PSrc/Server.p":`// Bank withdrawals: clients ask the server to debit accounts. The database owns the
// balances. The abstract-server test intentionally violates the minimum balance rule.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

/** Events used to communicate between the bank server and the backend database **/
// event: send update the database, i.e. the \`balance\` associated with the \`accountId\`
event UpdateQuery: (accountId: int, balance: int);
// event: send a read request for the \`accountId\`.
event ReadQuery: (accountId: int);
// event: send a response (\`balance\`) corresponding to the read request for an \`accountId\`
event ReadQueryResponse: (accountId: int, balance: int);

// The BankServer machine uses a database machine as a service to store the bank balance
// for all its clients. On receiving an WithdrawRequest (withdraw requests) from a client,
// it reads the current balance for the account, if there is enough money in the account
// then it updates the new balance in the database after withdrawal and sends a response
// back to the client.
machine BankServer {
  var database: Database;

  start state Init {
    entry (initialBalance: map[int, int]){
      database = new Database((server = this, initialBalance = initialBalance));
      goto WaitForWithdrawRequests;
    }
  }

  state WaitForWithdrawRequests {
    on WithdrawRequest do (withdrawalRequest: WithdrawRequestData) {
      var currentBalance: int;
      var response: WithdrawResponseData;

      // read the current account balance from the database
      currentBalance = ReadBankBalance(database, withdrawalRequest.accountId);
      // if there is enough money in account after withdrawal
      if(currentBalance - withdrawalRequest.amount >= 10) {
        UpdateBankBalance(database, withdrawalRequest.accountId, currentBalance - withdrawalRequest.amount);
        response = (status = WITHDRAW_SUCCESS, accountId = withdrawalRequest.accountId, balance = currentBalance - withdrawalRequest.amount, requestId = withdrawalRequest.requestId);
      }

      else // not enough money after withdraw
      {
        response = (status = WITHDRAW_ERROR, accountId = withdrawalRequest.accountId, balance = currentBalance, requestId = withdrawalRequest.requestId);
      }

      // send response to the client
      send withdrawalRequest.source, WithdrawResponse, response;
    }
  }
}

// The Database machine acts as a helper service for the Bank server and stores the bank
// balance for each account. There are two API's or functions to interact with the
// Database: ReadBankBalance and UpdateBankBalance.
machine Database {
  var server: BankServer;
  var balance: map[int, int];
  start state Init {
    entry(input: (server : BankServer, initialBalance: map[int, int])){
      server = input.server;
      balance = input.initialBalance;
    }

    on UpdateQuery do (query: (accountId: int, balance: int)) {
      assert query.accountId in balance, "Invalid accountId received in the update query!";
      balance[query.accountId] = query.balance;
    }

    on ReadQuery do (query: (accountId: int))
    {
      assert query.accountId in balance, "Invalid accountId received in the read query!";
      send server, ReadQueryResponse, (accountId = query.accountId, balance = balance[query.accountId]);
    }
  }
}

// Function to read the bank balance corresponding to the accountId
fun ReadBankBalance(database: Database, accountId: int) : int {
  var currentBalance: int;
  send database, ReadQuery, (accountId = accountId,);
  receive {
    case ReadQueryResponse: (response: (accountId: int, balance: int)) {
      currentBalance = response.balance;
    }
  }

  return currentBalance;
}

// Function to update the account balance for the account Id
fun UpdateBankBalance(database: Database, accountId: int, balance: int)
{
  send database, UpdateQuery, (accountId = accountId, balance = balance);
}
`,"../demos/bank/PTst/TestDriver.p":`// Bank withdrawals: clients ask the server to debit accounts. The database owns the
// balances. The abstract-server test intentionally violates the minimum balance rule.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

// Test driver that checks the system with a single Client.
machine TestWithSingleClient {
  start state Init {
    entry {
      // since client
      SetupClientServerSystem(1);
    }
  }
}

// Test driver that checks the system with multiple Clients.
machine TestWithMultipleClients {
  start state Init {
    entry {
      // multiple clients between (2, 4)
      SetupClientServerSystem(choose(3) + 2);
    }
  }
}

param nClients: int;

machine TestWithConfig {
  start state Init {
    entry {
      SetupClientServerSystem(nClients);
    }
  }
}

// creates a random map from accountId's to account balance of size \`numAccounts\`
fun CreateRandomInitialAccounts(numAccounts: int) : map[int, int]
{
  var i: int;
  var bankBalance: map[int, int];
  while(i < numAccounts) {
    bankBalance[i] = choose(100) + 10; // min 10 in the account
    /* Hint 1: Reduce the number of choices by changing the above line to the following:
    // bankBalance[i] = choose(10) + 10; // min 10 in the account
    */
    i = i + 1;
  }

  return bankBalance;
}

// setup the client server system with one bank server and \`numClients\` clients.
fun SetupClientServerSystem(numClients: int)
{
  var i: int;
  var server: BankServer;
  var accountIds: seq[int];
  var initAccBalance: map[int, int];

  // randomly initialize the account balance for all clients
  initAccBalance = CreateRandomInitialAccounts(numClients);
  // create bank server with the init account balance
  server = new BankServer(initAccBalance);

  // before client starts sending any messages make sure we
  // initialize the monitors or specifications
  announce Spec_BankBalanceIsAlwaysCorrect_Init, initAccBalance;

  accountIds = keys(initAccBalance);

  // create the clients
  while(i < sizeof(accountIds)) {
    new Client((serv = server, accountId = accountIds[i], balance = initAccBalance[accountIds[i]]));
    i = i + 1;
  }
}
`,"../demos/bank/PTst/Testscript.p":`// Bank withdrawals: clients ask the server to debit accounts. The database owns the
// balances. The abstract-server test intentionally violates the minimum balance rule.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

/* This file contains three different model checking scenarios */

// assert the properties for the single client and single server scenario
test tcSingleClient [main=TestWithSingleClient]:
assert BankBalanceIsAlwaysCorrect, GuaranteedWithDrawProgress in
(union Client, Bank, {
  TestWithSingleClient
}
);

// assert the properties for the two clients and single server scenario
test tcMultipleClients [main=TestWithMultipleClients]:
assert BankBalanceIsAlwaysCorrect, GuaranteedWithDrawProgress in
(union Client, Bank, {
  TestWithMultipleClients
}
);

// assert the properties for the single client and single server scenario but with abstract server
test tcAbstractServer [main=TestWithSingleClient]:
assert BankBalanceIsAlwaysCorrect, GuaranteedWithDrawProgress in
(union Client, AbstractBank, {
  TestWithSingleClient
}
);

// test with a parameterized number of clients
test param (nClients in [2, 3, 4]) tcParameterizedMultipleClients [main=TestWithConfig]:
assert BankBalanceIsAlwaysCorrect, GuaranteedWithDrawProgress in
(union Client, Bank, {
  TestWithConfig
}
);
`,"../demos/commit/PSpec/Atomicity.p":`// Two-phase commit: clients request writes; the coordinator asks every participant to
// prepare before committing. Timeouts and crashes can interrupt this agreement.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

// event: initialize the AtomicityInvariant spec monitor
event Monitor_AtomicityInitialize: int;

// We would like to assert the atomicity property that: if a transaction is committed by
// the coordinator then it was agreed on by all participants
spec AtomicityInvariant observes WriteTransResponse, PrepareResponse, Monitor_AtomicityInitialize
{
  // a map from transaction id to a map from responses status to number of participants with that response
  var participantsResponse: map[int, map[TransactionStatus, int]];
  var numParticipants: int;
  start state Init {
    on Monitor_AtomicityInitialize goto WaitForEvents with (n: int) {
      numParticipants = n;
    }
  }

  state WaitForEvents {
    // snappea-lint: allow unused-payload-field -- counts responses per transaction; each participant responds once
    on PrepareResponse do (response: PrepareResponseData){
      var transactionId: int;
      transactionId = response.transactionId;

      if(!(transactionId in participantsResponse)) {
        participantsResponse[transactionId] = default(map[TransactionStatus, int]);
        participantsResponse[transactionId][SUCCESS] = 0;
        participantsResponse[transactionId][ERROR] = 0;
      }

      participantsResponse[transactionId][response.status] = participantsResponse[transactionId][response.status] + 1;
    }

    on WriteTransResponse do (response: WriteTransResponseData) {
      assert (response.transactionId in participantsResponse || response.status == TIMEOUT),
      format ("Write transaction was responded to the client without receiving any responses from the participants!");

      if(response.status == SUCCESS) {
        assert participantsResponse[response.transactionId][SUCCESS] == numParticipants,
        format ("Write transaction was responded as committed before receiving success from all participants. ") +
        format ("participants sent success: {0}, participants sent error: {1}", participantsResponse[response.transactionId][SUCCESS],
        participantsResponse[response.transactionId][ERROR]);
      }

      else if(response.status == ERROR)
      {
        assert participantsResponse[response.transactionId][ERROR] > 0,
        format ("Write transaction {0} was responded as failed before receiving error from atleast one participant.", response.transactionId) +
        format ("participants sent success: {0}, participants sent error: {1}", participantsResponse[response.transactionId][SUCCESS],
        participantsResponse[response.transactionId][ERROR]);
      }

      // remove the transaction information
      participantsResponse -= (response.transactionId);
    }
  }
}

// Every received transaction from a client must be eventually responded back. Note, the
// usage of hot and cold states.
spec Progress observes WriteTransRequest, WriteTransResponse {
  var pendingTransactions: int;
  start state Init {
    on WriteTransRequest goto WaitForResponses with {
      pendingTransactions = pendingTransactions + 1;
    }
  }

  hot state WaitForResponses
  {
    on WriteTransResponse do {
      pendingTransactions = pendingTransactions - 1;
      if(pendingTransactions == 0) {
        goto AllTransactionsFinished;
      }
    }

    on WriteTransRequest do {
      pendingTransactions = pendingTransactions + 1;
    }
  }

  cold state AllTransactionsFinished {
    on WriteTransRequest goto WaitForResponses with {
      pendingTransactions = pendingTransactions + 1;
    }
  }
}
`,"../demos/commit/PSrc/Coordinator.p":`// Two-phase commit: clients request writes; the coordinator asks every participant to
// prepare before committing. Timeouts and crashes can interrupt this agreement.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

/* User Defined Types */

// a transaction consisting of the key, value, and the unique transaction id.
type Transaction = (key: string, value: int, transactionId: int);
// payload type associated with the \`WriteTransRequest\` event where \`client\`: client sending the
// transaction, \`transaction\`: transaction to be committed.
type WriteTransRequestData = (client: Client, transaction: Transaction);
// payload type associated with the \`WriteTransResponse\` event where \`transactionId\` is the transaction Id
// and \`status\` is the return status of the transaction request.
type WriteTransResponseData = (transactionId: int, status: TransactionStatus);
// payload type associated with the \`ReadTransRequest\` event where \`client\` is the Client
// machine sending
// the read request and \`key\` is the key whose value the client wants to read.
type ReadTransRequestData = (client: Client, key: string);
// payload type associated with the \`ReadTransResponse\` event where \`value\` is the value
// corresponding to
// the \`key\` in the read request and \`status\` is the read status (e.g., success or failure)
type ReadTransResponseData = (key: string, value: int, status: TransactionStatus);

// transaction status
enum TransactionStatus {
  SUCCESS,
  ERROR,
  TIMEOUT
}

/* Events used by the 2PC clients to communicate with the 2PC coordinator */
// event: write transaction request (client to coordinator)
event WriteTransRequest : WriteTransRequestData;
// event: write transaction response (coordinator to client)
event WriteTransResponse : WriteTransResponseData;
// event: read transaction request (client to coordinator)
event ReadTransRequest : ReadTransRequestData;
// event: read transaction response (participant to client)
event ReadTransResponse: ReadTransResponseData;

/* Events used for communication between the coordinator and the participants */
// event: prepare request for a transaction (coordinator to participant)
event PrepareRequest: PrepareRequestData;
// event: prepare response for a transaction (participant to coodinator)
event PrepareResponse: PrepareResponseData;
// event: commit transaction (coordinator to participant)
event CommitTrans: int;
// event: abort transaction (coordinator to participant)
event AbortTrans: int;

/* User Defined Types */
// payload type associated with the \`PrepareRequest\` event
type PrepareRequestData = Transaction;
// payload type assocated with the \`PrepareResponse\` event where \`participant\` is the
// participant machine
// sending the response, \`transactionId\` is the transaction id, and \`status\` is the status of the prepare
// request for that transaction.
type PrepareResponseData = (participant: Participant, transactionId: int, status: TransactionStatus);

// event: inform participant about the coordinator
event InformCoordinator: Coordinator;

// The Coordinator machine receives write and read transactions from the clients. The
// coordinator machine services these transactions one by one in the order in which they
// were received. On receiving a write transaction the coordinator sends prepare request to
// all the participants and waits for prepare responses from all the participants. Based on
// the responses, the coordinator either commits or aborts the transaction. If the
// coordinator fails to receive agreement from participants in time, then it timesout and
// aborts the transaction. On receiving a read transaction, the coordinator randomly
// selects a participant and forwards the read request to that participant.
machine Coordinator {
  // set of participants
  var participants: set[Participant];
  // current write transaction being handled
  var currentWriteTransReq: WriteTransRequestData;
  // previously seen transaction ids
  var seenTransIds: set[int];
  var timer: Timer;

  start state Init {
    entry (payload: set[Participant]){
      participants = payload;
      timer = CreateTimer(this);
      // inform all participants that I am the coordinator
      BroadcastToAllParticipants(InformCoordinator, this);
      goto WaitForTransactions;
    }
  }

  state WaitForTransactions {
    on WriteTransRequest do (wTrans : WriteTransRequestData) {
      if(wTrans.transaction.transactionId in seenTransIds) // transactionId have to be unique
      {
        send wTrans.client, WriteTransResponse, (transactionId = wTrans.transaction.transactionId, status = TIMEOUT);
        return;
      }

      seenTransIds += (wTrans.transaction.transactionId);
      currentWriteTransReq = wTrans;
      BroadcastToAllParticipants(PrepareRequest, wTrans.transaction);
      //start timer while waiting for responses from all participants
      StartTimer(timer);
      goto WaitForPrepareResponses;
    }

    on ReadTransRequest do (rTrans : ReadTransRequestData) {
      // non-deterministically pick a participant to read from.
      send choose(participants), ReadTransRequest, rTrans;
    }

    // when in this state it is fine to drop these messages as they are from the previous transaction
    ignore PrepareResponse, TimeOut;
  }

  var countPrepareResponses: int;

  state WaitForPrepareResponses {
    // defer requests, we are going to process transactions sequentially
    defer WriteTransRequest;

    on PrepareResponse do (response : PrepareResponseData) {
      // check if the response is for the current transaction else ignore it
      if (currentWriteTransReq.transaction.transactionId == response.transactionId) {
        if(response.status == SUCCESS) {
          countPrepareResponses = countPrepareResponses + 1;
          // check if we have received all responses
          if(countPrepareResponses == sizeof(participants)) {
            // lets commit the transaction
            DoGlobalCommit();
            // safe to go back and service the next transaction
            goto WaitForTransactions;
          }
        }

        else {
          DoGlobalAbort(ERROR);
          // safe to go back and service the next transaction
          goto WaitForTransactions;
        }
      }
    }

    // on timeout abort the transaction
    on TimeOut goto WaitForTransactions with {
      DoGlobalAbort(TIMEOUT);
    }

    on ReadTransRequest do (rTrans : ReadTransRequestData) {
      // non-deterministically pick a participant to read from.
      send choose(participants), ReadTransRequest, rTrans;
    }

    exit {
      countPrepareResponses = 0;
    }
  }

  fun DoGlobalAbort(respStatus: TransactionStatus) {
    // ask all participants to abort and fail the transaction
    BroadcastToAllParticipants(AbortTrans, currentWriteTransReq.transaction.transactionId);
    send currentWriteTransReq.client, WriteTransResponse, (transactionId = currentWriteTransReq.transaction.transactionId, status = respStatus);
    if(respStatus != TIMEOUT)
    CancelTimer(timer);
  }

  fun DoGlobalCommit() {
    // ask all participants to commit and respond to client
    BroadcastToAllParticipants(CommitTrans, currentWriteTransReq.transaction.transactionId);
    send currentWriteTransReq.client, WriteTransResponse,
    (transactionId = currentWriteTransReq.transaction.transactionId, status = SUCCESS);
    CancelTimer(timer);
  }

  //function to broadcast messages to all participants
  fun BroadcastToAllParticipants(message: event, payload: any)
  {
    var i: int;
    while (i < sizeof(participants)) {
      send participants[i], message, payload;
      i = i + 1;
    }
  }
}
`,"../demos/commit/PSrc/Participant.p":`// Two-phase commit: clients request writes; the coordinator asks every participant to
// prepare before committing. Timeouts and crashes can interrupt this agreement.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// Each participant maintains a local key-value store which is updated based on the
// transactions committed by the coordinator. On receiving a prepare request from the
// coordinator, the participant chooses to either accept or reject the transaction.

machine Participant {
  // local key value store
  var kvStore: map[string, Transaction];
  // pending write transactions that have not been committed or aborted yet.
  var pendingWriteTrans: map[int, Transaction];
  // coordinator machine
  var coordinator: Coordinator;

  start state Init {
    on InformCoordinator goto WaitForRequests with (coor: Coordinator) {
      coordinator = coor;
    }

    defer ShutDown;
  }

  state WaitForRequests {
    on AbortTrans do (transactionId: int) {
      // check that abort transaction request is received for a pending transaction only.
      assert transactionId in pendingWriteTrans,
      format ("Abort request for a non-pending transaction, transactionId: {0}, pendingTrans set: {1}",
      transactionId, pendingWriteTrans);
      // remove the transaction from the pending transactions set
      pendingWriteTrans -= (transactionId);
    }

    on CommitTrans do (transactionId:int) {
      // check that  commit transaction request is received for a pending transactions only.
      assert transactionId in pendingWriteTrans,
      format ("Commit request for a non-pending transaction, transactionId: {0}, pendingTrans set: {1}",
      transactionId, pendingWriteTrans);
      // commit the transaction locally
      kvStore[pendingWriteTrans[transactionId].key] = pendingWriteTrans[transactionId];
      // remove the transaction from the pending transactions set
      pendingWriteTrans -= (transactionId);
    }

    on PrepareRequest do (prepareReq :PrepareRequestData) {
      // cannot receive prepare for an already pending transaction
      assert !(prepareReq.transactionId in pendingWriteTrans),
      format ("Duplicate transaction ids not allowed!, received transactionId: {0}, pending transactions: {1}",
      prepareReq.transactionId, pendingWriteTrans);
      // add the transaction to the pending transactions set
      pendingWriteTrans[prepareReq.transactionId] = prepareReq;
      // accept the transaction unless it is older than the value already stored for the key
      if (!(prepareReq.key in kvStore) || prepareReq.transactionId > kvStore[prepareReq.key].transactionId) {
        send coordinator, PrepareResponse, (participant = this, transactionId = prepareReq.transactionId, status = SUCCESS);
      }
      else {
        send coordinator, PrepareResponse, (participant = this, transactionId = prepareReq.transactionId, status = ERROR);
      }
    }

    on ReadTransRequest do (request: ReadTransRequestData) {
      // clients read only keys they wrote, after the write committed on every participant
      assert request.key in kvStore, format ("read of key {0}, which was never committed", request.key);
      send request.client, ReadTransResponse, (key = request.key, value = kvStore[request.key].value, status = SUCCESS);
    }

    on ShutDown goto Crashed;
  }

  // A crashed participant takes no part in transactions. A read sent to it fails fast,
  // as a refused connection would, so the client is not left waiting forever.
  state Crashed {
    on ReadTransRequest do (request: ReadTransRequestData) {
      send request.client, ReadTransResponse, (key = request.key, value = -1, status = TIMEOUT);
    }

    ignore PrepareRequest, CommitTrans, AbortTrans, ShutDown;
  }
}
`,"../demos/commit/PSrc/TwoPhaseCommitModules.p":`// Two-phase commit: clients request writes; the coordinator asks every participant to
// prepare before committing. Timeouts and crashes can interrupt this agreement.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// the two phase commit module
module TwoPhaseCommit = union {
  Coordinator, Participant
}
, Timer;
`,"../demos/commit/PTst/Client.p":`// Two-phase commit: clients request writes; the coordinator asks every participant to
// prepare before committing. Timeouts and crashes can interrupt this agreement.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

// The client machine below implements the client of the two-phase-commit transaction
// service. Each client issues N non-deterministic write-transactions, if the transaction
// succeeds then it performs a read-transaction on the same key and asserts the value.
machine Client {
  // the coordinator machine
  var coordinator: Coordinator;
  // current transaction issued by the client
  var currTransaction : Transaction;
  // number of transactions to be issued
  var N: int;
  // uniqie client Id
  var id: int;

  start state Init {
    entry (payload : (coordinator: Coordinator, n : int, id: int)) {
      coordinator = payload.coordinator;
      N = payload.n;
      id = payload.id;
      goto SendWriteTransaction;
    }
  }

  state SendWriteTransaction {
    entry {
      currTransaction = ChooseRandomTransaction(id);
      send coordinator, WriteTransRequest, (client = this, transaction = currTransaction);
    }

    on WriteTransResponse goto ConfirmTransaction;
  }

  state ConfirmTransaction {
    entry (writeResp: WriteTransResponseData) {
      // assert that if write transaction was successful then value read is the value written.
      if(writeResp.status == SUCCESS) {
        send coordinator, ReadTransRequest, (client= this, key = currTransaction.key);
        // await response from the participant
        receive {
          case ReadTransResponse: (readResp: ReadTransResponseData) {
            // a crashed participant answers TIMEOUT; a live one must have the committed value
            assert readResp.status == TIMEOUT || readResp.key == currTransaction.key && readResp.value == currTransaction.value,
            format ("Record read is not same as what was written by the client:: read - {0}, written - {1}",
            readResp.value, currTransaction.value);
          }
        }
      }

      // has more work to do?
      if(N > 0) {
        N = N - 1;
        goto SendWriteTransaction;
      }
    }
  }
}

// Each client writes its own keys, so no other client's write can land between a write
// and the read that checks it.
// Transaction ids come in any order and can repeat, as retried or delayed requests would:
// the coordinator must reject repeats and participants must reject stale writes.
fun ChooseRandomTransaction(clientId: int): Transaction {
  return (key = format("{0}-{1}", clientId, choose(10)), value = choose(10), transactionId = clientId * 100 + choose(10));
}

// two phase commit client module
module TwoPCClient = {
  Client
}
;
`,"../demos/commit/PTst/TestDriver.p":`// Two-phase commit: clients request writes; the coordinator asks every participant to
// prepare before committing. Timeouts and crashes can interrupt this agreement.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

// type that represents the configuration of the system under test
type t2PCConfig = (
numClients: int,
numParticipants: int,
numTransPerClient: int,
failParticipants: int
);

// function that creates the two phase commit system along with the machines in its
// environment (test harness)
fun SetUpTwoPhaseCommitSystem(config: t2PCConfig)
{
  var coordinator : Coordinator;
  var participants: set[Participant];
  var i : int;

  // create participants
  while (i < config.numParticipants) {
    participants += (new Participant());
    i = i + 1;
  }

  // initialize the monitors (specifications)
  InitializeTwoPhaseCommitSpecifications(config.numParticipants);

  // create the coordinator
  coordinator = new Coordinator(participants);

  // create the clients
  i = 0;
  while(i < config.numClients)
  {
    new Client((coordinator = coordinator, n = config.numTransPerClient, id = i + 1));
    i = i + 1;
  }

  // create the failure injector if we want to inject failures
  if(config.failParticipants > 0) {
    CreateFailureInjector((nodes = participants, nFailures = config.failParticipants));
  }
}

fun InitializeTwoPhaseCommitSpecifications(numParticipants: int) {
  // inform the monitor the number of participants in the system
  announce Monitor_AtomicityInitialize, numParticipants;
}

/*
This machine creates the 3 participants, 1 coordinator, and 1 clients
*/
machine SingleClientNoFailure {
  start state Init {
    entry {
      var config: t2PCConfig;

      config = (numClients = 1,
      numParticipants = 3,
      numTransPerClient = 2,
      failParticipants = 0);

      SetUpTwoPhaseCommitSystem(config);
    }
  }
}

/*
This machine creates the 3 participants, 1 coordinator, and 2 clients
*/
machine MultipleClientsNoFailure {
  start state Init {
    entry {
      var config: t2PCConfig;
      config =
      (numClients = 2,
      numParticipants = 3,
      numTransPerClient = 2,
      failParticipants = 0);

      SetUpTwoPhaseCommitSystem(config);
    }
  }
}

/*
This machine creates the 3 participants, 1 coordinator, 1 Failure injector, and 2 clients
*/
machine MultipleClientsWithFailure {
  start state Init {
    entry {
      var config: t2PCConfig;
      config =
      (numClients = 2,
      numParticipants = 3,
      numTransPerClient = 2,
      failParticipants = 1);

      SetUpTwoPhaseCommitSystem(config);
    }
  }
}

// Parameters for system configuration
param pNumClients: int;
param pNumParticipants: int;
param pNumTransPerClient: int;
param pFailParticipants: int;
/*
This machine allows parameterized testing with configurable number of clients, participants, and failures
*/

machine TestWithConfig {
  start state Init {
    entry {
      var config: t2PCConfig;
      config = (
      numClients = pNumClients,
      numParticipants = pNumParticipants,
      numTransPerClient = pNumTransPerClient,
      failParticipants = pFailParticipants
      );

      SetUpTwoPhaseCommitSystem(config);
    }
  }
}
`,"../demos/commit/PTst/TestScripts.p":`// Two-phase commit: clients request writes; the coordinator asks every participant to
// prepare before committing. Timeouts and crashes can interrupt this agreement.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

// checks the atomicity and progress specs, that all events are handled, and the local
// assertions in the P machines.
test tcSingleClientNoFailure [main = SingleClientNoFailure]:
assert AtomicityInvariant, Progress in
(union TwoPhaseCommit, TwoPCClient, FailureInjector, {
  SingleClientNoFailure
}
);

// asserts the liveness monitor along with the default properties
test tcMultipleClientsNoFailure [main = MultipleClientsNoFailure]:
assert AtomicityInvariant, Progress in
(union TwoPhaseCommit, TwoPCClient, FailureInjector, {
  MultipleClientsNoFailure
}
);

// asserts the liveness monitor along with the default properties
test tcMultipleClientsWithFailure [main = MultipleClientsWithFailure]:
assert Progress in (union TwoPhaseCommit, TwoPCClient, FailureInjector, {
  MultipleClientsWithFailure
}
);

// parametric testing of all parameters
test param (pNumClients in [2, 3], pNumParticipants in [3, 4, 5],
pNumTransPerClient in [1, 2], pFailParticipants in [0, 1])
assume (pNumParticipants > pNumClients && pFailParticipants < pNumParticipants/2)
(2 wise) tcParametricTests [main=TestWithConfig]:
assert AtomicityInvariant, Progress in
(union TwoPhaseCommit, TwoPCClient, FailureInjector, {
  TestWithConfig
}
);
`,"../demos/common/FailureInjector/FailureInjector.p":`// Shared environment model: timers and crash injection make nondeterministic choices so
// the checker can explore different delivery and failure orders.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.
// $ is a model choice: the checker explores both outcomes across schedules.

/*
The failure injector machine randomly selects a replica machine and enqueues the special event "halt".
*/
event DelayNodeFailure;
// event: event sent by the failure injector to shutdown a node
event ShutDown: machine;

machine FailureInjector {
  var nFailures: int;
  var nodes: set[machine];

  start state Init {
    entry (config: (nodes: set[machine], nFailures: int)) {
      nFailures = config.nFailures;
      nodes = config.nodes;
      assert nFailures < sizeof(nodes);
      goto FailOneNode;
    }
  }

  state FailOneNode {
    entry {
      var fail: machine;

      if (nFailures == 0) {

        raise halt; // done with all failures

      }
      else {
        if($) {
          fail = choose(nodes);
          send fail, ShutDown, fail;
          nodes -= (fail);
          nFailures = nFailures - 1;
        }

        // come back for the next failure, or to try this one again later
        send this, DelayNodeFailure;
      }
    }

    on DelayNodeFailure goto FailOneNode;
  }
}

// function to create the failure injection
fun CreateFailureInjector(config: (nodes: set[machine], nFailures: int)) {
  new FailureInjector(config);
}

// failure injector module
module FailureInjector = {
  FailureInjector
}
;
`,"../demos/common/FailureInjector/NetworkFunctions.p":`// Shared environment model: timers and crash injection make nondeterministic choices so
// the checker can explore different delivery and failure orders.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.
// $ is a model choice: the checker explores both outcomes across schedules.

// unreliable send operation that drops messages on the ether nondeterministically
fun UnReliableSend(target: machine, message: event, payload: any) {
  // nondeterministically drop messages
  // $: choose()
  if($) send target, message, payload;
}

// unrelialbe broadcast function
fun UnreliableBroadcast(ms: set[machine], ev: event, payload: any) {
  var i: int;
  while (i < sizeof(ms)) {
    UnReliableSend(ms[i], ev, payload);
    i = i + 1;
  }
}

// relialbe broadcast function
fun ReliableBroadcast(ms: set[machine], ev: event, payload: any) {
  var i: int;
  while (i < sizeof(ms)) {
    send ms[i], ev, payload;
    i = i + 1;
  }
}
`,"../demos/common/Timer/Timer.p":`// Shared environment model: timers and crash injection make nondeterministic choices so
// the checker can explore different delivery and failure orders.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// The timer state machine models the non-deterministic behavior of an OS timer

// Events used to interact with the timer machine
event StartTimer;
event CancelTimer;
event TimeOut;
event DelayedTimeOut;

machine Timer {
  // user/client of the timer
  var client: machine;

  start state Init {
    entry (_client : machine) {
      client = _client;
      goto WaitForTimerRequests;
    }
  }

  state WaitForTimerRequests {
    on StartTimer goto TimerStarted;

    ignore CancelTimer, DelayedTimeOut;
  }

  state TimerStarted {
    entry {
      // Only fire the timer with a chance of 1/10 to avoid livelocks
      if(choose(10) == 0) {
        send client, TimeOut;
        goto WaitForTimerRequests;
      }
      else {
        send this, DelayedTimeOut;
      }
    }

    on DelayedTimeOut goto TimerStarted;
    on CancelTimer goto WaitForTimerRequests;
    defer StartTimer;
  }
}

// Functions or API's to interact with the OS Timer
// create timer
fun CreateTimer(client: machine) : Timer {
  return new Timer(client);
}

// start timer
fun StartTimer(timer: Timer) {
  send timer, StartTimer;
}

// cancel timer
fun CancelTimer(timer: Timer) {
  send timer, CancelTimer;
}
`,"../demos/common/Timer/TimerModules.p":`// Shared environment model: timers and crash injection make nondeterministic choices so
// the checker can explore different delivery and failure orders.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

/* Create the timer module which consists of only the timer machine */
module Timer = {
  Timer
}
;
`,"../demos/detector/PSpec/ReliableFailureDetector.p":`// Failure detection: the detector sends heartbeats and suspects silent nodes. Delayed
// replies can look like crashes; the rule checks reported failures against actual crashes.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

// ReliableFailureDetector is a liveness property to assert that all nodes that have been
// shutdown by the failure injector will eventually be detected by the failure detector as
// a failed node

spec ReliableFailureDetector observes NotifyNodesDown, ShutDown {
  // set of nodes that are shutdown by the failure injector but
  // have not been detected.
  var nodesShutdownAndNotDetected: set[Node];
  // set of nodes that have been marked as down by the failure detector
  var nodesDownDetected: set[Node];

  // State where all the nodes that are shutdown by failure injector
  // have been detected by the failure detector
  start state AllShutdownNodesAreDetected {
    on NotifyNodesDown do (nodes: set[Node])
    {
      var i: int;
      while(i < sizeof(nodes))
      {
        nodesShutdownAndNotDetected -= (nodes[i]);
        nodesDownDetected += (nodes[i]);
        i = i + 1;
      }
    }

    on ShutDown do (node: machine) {
      if(!((node as Node) in nodesDownDetected)) {
        nodesShutdownAndNotDetected += (node as Node);
        goto NodesShutDownButNotDetected;
      }
    }
  }

  // intermediate "unstable" state where the failure detector has not detected all the nodes
  // that have been shutdown by the failure injector
  hot state NodesShutDownButNotDetected {
    on NotifyNodesDown do (nodes: set[Node])
    {
      var i: int;
      while(i < sizeof(nodes))
      {
        nodesShutdownAndNotDetected -= (nodes[i]);
        nodesDownDetected += (nodes[i]);
        i = i + 1;
      }

      if(sizeof(nodesShutdownAndNotDetected) == 0)
      goto AllShutdownNodesAreDetected; // return to the stable state
    }

    on ShutDown do (node: machine) {
      if(!((node as Node) in nodesDownDetected))
      nodesShutdownAndNotDetected += (node as Node);
    }
  }
}
`,"../demos/detector/PSrc/Client.p":`// Failure detection: the detector sends heartbeats and suspects silent nodes. Delayed
// replies can look like crashes; the rule checks reported failures against actual crashes.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// Client machine that keeps track of the alive nodes in the system

machine Client {
  var myViewOfAliveNodes: set[Node];

  start state Init {
    entry (nodes: set[Node]){
      myViewOfAliveNodes = nodes;
      // do something with the alive nodes
    }

    on NotifyNodesDown do (dead_nodes: set[Node]){
      var i : int;
      print format("Nodes {0} are down!", dead_nodes);
      while(i < sizeof(dead_nodes))
      {
        myViewOfAliveNodes -= (dead_nodes[i]);
        i = i + 1;
      }
    }
  }
}
`,"../demos/detector/PSrc/FailureDetector.p":`// Failure detection: the detector sends heartbeats and suspects silent nodes. Delayed
// replies can look like crashes; the rule checks reported failures against actual crashes.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// event: ping nodes (from failure detector to nodes)
event Ping: (detector: FailureDetector, trial: int);
// event: pong detector (response to ping) (from nodes to failure detector)
event Pong: (node: Node, trial: int);
// event: failure notification to the client (from failure detector to client)
event NotifyNodesDown: set[Node];

// FailureDetector machine monitors whether a set of nodes in the system are alive
// (responsive). It periodically sends ping message to each node and waits for a pong
// message from the nodes. The nodes that do not send a pong message after multiple
// attempts are marked as down or failed and notified to the client nodes so that they can
// update their view of the system.
machine FailureDetector {
  // set of nodes to be monitored
  var nodes: set[Node];
  // set of registered clients
  var clients: set[Client];
  // num of ping attempts made
  var attempts: int;
  // set of alive nodes
  var alive: set[Node];
  // nodes that have responded in the current round
  var respondedThisRound: set[machine];
  // timer to wait for responses from nodes
  var timer: Timer;

  start state Init {
    entry (config: (nodes: set[Node], clients: set[Client])) {
      nodes = config.nodes;
      alive = config.nodes;
      clients = config.clients;
      timer = CreateTimer(this);
      goto SendPingsToAllNodes;
    }
  }

  state SendPingsToAllNodes {
    entry {
      var unresponsiveNodes: set[Node];

      if (sizeof(alive) == 0) {

        raise halt; // stop myself, no work to do, there are no alive nodes!

      }

      // compute nodes that have not responded with pongs
      unresponsiveNodes = PotentiallyDownNodes();
      // send ping events to machines that have not responded in the previous attempt
      UnreliableBroadcast(unresponsiveNodes, Ping, (detector =  this, trial = attempts));
      // start wait timer to wait for pong responses
      StartTimer(timer);
    }

    on Pong do (pong: (node: Node, trial: int)) {
      // collect pong responses from alive nodes
      // no need to do any for pong messages from nodes that have marked failed.
      if (pong.node in alive) {
        respondedThisRound += (pong.node);
        if (sizeof(respondedThisRound) == sizeof(alive)) {
          // status of alive nodes has not changed
          CancelTimer(timer);
          goto ResetAndStartAgain;
        }
      }
    }

    on TimeOut do {
      var nodesDown: set[Node];
      // one more attempt finished
      attempts = attempts + 1;
      // the Pong handler cancels the timer once every alive node has responded
      assert sizeof(respondedThisRound) < sizeof(alive), "timed out after every alive node responded";
      // maximum number of attempts == 3
      if(attempts < 3) {
        // try again by re-pinging the nodes that have not responded
        goto SendPingsToAllNodes;
      }

      // inform clients about the nodes down
      nodesDown = ComputeNodesDownAndUpdateAliveSet();
      // notification to the client is assumed to be a reliable send so that the client gets an updated view
      ReliableBroadcast(clients, NotifyNodesDown, nodesDown);

      // lets reset and restart the failure detection
      goto ResetAndStartAgain;
    }
  }

  state ResetAndStartAgain {
    entry {
      // prepare for the next detection phase
      attempts = 0;
      respondedThisRound = default(set[Node]);
      // start timer for inter-phase waiting
      StartTimer(timer);
    }

    on TimeOut goto SendPingsToAllNodes;
    // detection has finish, these are all delayed pongs and must be ignored
    ignore Pong;
  }

  // compute the potentially down nodes
  // i.e., nodes that have not responded Pong in this round
  fun PotentiallyDownNodes() : set[Node] {
    var i: int;
    var nodesNotResponded: set[Node];
    while (i < sizeof(nodes)) {
      if (nodes[i] in alive && !(nodes[i] in respondedThisRound)) {
        nodesNotResponded += (nodes[i]);
      }

      i = i + 1;
    }

    return nodesNotResponded;
  }

  // compute the nodes that might be down and also update the alive set accordingly
  fun ComputeNodesDownAndUpdateAliveSet() : set[Node] {
    var i: int;
    var nodesDown: set[Node];
    while (i < sizeof(nodes)) {
      if (nodes[i] in alive && !(nodes[i] in respondedThisRound)) {
        alive -= (nodes[i]);
        nodesDown += (nodes[i]);
      }

      i = i + 1;
    }

    return nodesDown;
  }
}
`,"../demos/detector/PSrc/FailureDetectorModules.p":`// Failure detection: the detector sends heartbeats and suspects silent nodes. Delayed
// replies can look like crashes; the rule checks reported failures against actual crashes.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// module to represent the Failure Detector
module FailureDetector = (union {
  FailureDetector, Node, Client
}
, Timer);
`,"../demos/detector/PSrc/Node.p":`// Failure detection: the detector sends heartbeats and suspects silent nodes. Delayed
// replies can look like crashes; the rule checks reported failures against actual crashes.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// Node machine sends a pong message on receiving a ping
machine Node {
  start state WaitForPing {
    on Ping do (request: (detector: FailureDetector, trial: int)) {
      UnReliableSend(request.detector, Pong, (node = this, trial = request.trial));
    }

    on ShutDown do {
      raise halt;
    }
  }
}
`,"../demos/detector/PTst/TestDriver.p":`// Failure detection: the detector sends heartbeats and suspects silent nodes. Delayed
// replies can look like crashes; the rule checks reported failures against actual crashes.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

type SystemConfig = (
numNodes: int,
numClients: int
);

// Setup a system with 3 nodes and 2 clients
machine TestMultipleClients {
  start state Init {
    entry {
      var config: SystemConfig;
      config = (numNodes = 3, numClients = 2);
      SetupSystemWithFailureInjector(config);
    }
  }
}

param numNodes: int;
param numClients: int;

machine TestWithConfig {
  start state Init {
    entry {
      var config: SystemConfig;
      config = (numNodes = numNodes, numClients = numClients);
      SetupSystemWithFailureInjector(config);
    }
  }
}

// setup the system for failure detection
fun SetupSystemWithFailureInjector(config: SystemConfig)
{
  var i : int;
  var nodes: set[Node];
  var clients: set[Client];
  // create Nodes
  while(i < config.numNodes) {
    nodes += (new Node());
    i = i + 1;
  }

  i = 0;
  // create clients
  while(i < config.numClients) {
    clients += (new Client(nodes));
    i = i + 1;
  }

  // create the failure detector
  new FailureDetector((nodes = nodes, clients = clients));

  // create the failure injector
  new FailureInjector((nodes = nodes, nFailures = sizeof(nodes)/2 + 1));
}
`,"../demos/detector/PTst/TestScript.p":`// Failure detection: the detector sends heartbeats and suspects silent nodes. Delayed
// replies can look like crashes; the rule checks reported failures against actual crashes.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

test tcTest_FailureDetector [main=TestMultipleClients]:
assert ReliableFailureDetector in
union {
  TestMultipleClients
}
, FailureDetector, FailureInjector;

// Test case that ensures clients don't outnumber nodes for better monitoring distribution
test param (numNodes in [3, 4, 5], numClients in [2, 3, 4]) assume (numClients <= numNodes) tcTest_BalancedLoad [main=TestWithConfig]:
assert ReliableFailureDetector in
union {
  TestWithConfig
}
, FailureDetector, FailureInjector;
`,"../demos/espresso/PSpec/Safety.p":`// Coffee maker: users press controls while sensors report heating, grinding, and brewing.
// The safety rule checks that brewing starts only in a valid state.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

/* Events used to inform monitor about the internal state of the CoffeeMaker */
event InWarmUpState;
event InReadyState;
event InBeansGrindingState;
event InCoffeeBrewingState;
event ErrorHappened;
event ResetPerformed;

// We would like to ensure that the coffee maker moves through the expected modes of
// operation. We want to make sure that the coffee maker always transitions through the
// following sequence of states: Steady operation: WarmUp -> Ready -> GrindBeans ->
// MakeCoffee -> Ready With Error: If an error occurs in any of the states above then the
// Coffee machine stays in the error state until it is reset and after which it returns to
// the Warmup state.
spec EspressoMachineModesOfOperation
observes InWarmUpState, InReadyState, InBeansGrindingState, InCoffeeBrewingState, ErrorHappened, ResetPerformed
{
  start state StartUp {
    on InWarmUpState goto WarmUp;
  }

  hot state WarmUp {
    on ErrorHappened goto Error;
    on InReadyState goto Ready;
  }

  state Ready {
    ignore InReadyState;
    on InBeansGrindingState goto BeanGrinding;
    on ErrorHappened goto Error;
  }

  hot state BeanGrinding {
    on InCoffeeBrewingState goto MakingCoffee;
    on ErrorHappened goto Error;
  }

  hot state MakingCoffee {
    on InReadyState goto Ready;
    on ErrorHappened goto Error;
  }

  state Error {
    on ResetPerformed goto StartUp;
    ignore ErrorHappened;
  }
}
`,"../demos/espresso/PSrc/CoffeeMaker.p":`// Coffee maker: users press controls while sensors report heating, grinding, and brewing.
// The safety rule checks that brewing starts only in a valid state.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.
// $ is a model choice: the checker explores both outcomes across schedules.

/* Requests or operations from the controller to coffee maker */

// event: warmup request when the coffee maker starts or resets
event WarmUpRequest;
// event: grind beans request before making coffee
event GrindBeansRequest;
// event: start brewing coffee
event StartEspressoRequest;
// event start steamer
event StartSteamerRequest;
// event: stop steamer
event StopSteamerRequest;

/* Responses from the coffee maker to the controller */
// event: completed grinding beans
event GrindBeansCompleted;
// event: completed brewing and pouring coffee
event EspressoCompleted;
// event: warmed up the machine and read to make coffee
event WarmUpCompleted;

/* Error messages from the coffee maker to control panel or controller*/
// event: no water for coffee, refill water!
event WaterDepleted;
// event: no beans for coffee, refill beans!
event BeansDepleted;
// event: the heater to warm the machine is broken!
event WarmerError;

// EspressoCoffeeMaker receives requests from the control panel of the coffee machine and
// based on its state e.g., whether heater is working, or it has beans and water, the maker
// responds back to the controller if the operation succeeded or errored.
machine EspressoCoffeeMaker {
  // control panel of the coffee machine that sends inputs to the coffee maker
  var controller: CoffeeMakerControlPanel;

  start state WaitForRequests {
    entry (_controller: CoffeeMakerControlPanel) {
      controller = _controller;
    }

    on WarmUpRequest do {
      if (!HeaterWorks()) {
        send controller, WarmerError;
      }
      else {
        send controller, WarmUpCompleted;
      }
    }

    on GrindBeansRequest do {
      if (!HasBeans()) {
        send controller, BeansDepleted;
      }
      else {
        send controller, GrindBeansCompleted;
      }
    }

    on StartEspressoRequest do {
      if (!HasWater()) {
        send controller, WaterDepleted;
      }
      else {
        send controller, EspressoCompleted;
      }
    }

    on StartSteamerRequest do {
      if (!HasWater()) {
        send controller, WaterDepleted;
      }
    }

    on StopSteamerRequest do {
      /* do nothing, steamer stopped */
    }
  }

  // nondeterministic functions to trigger different behaviors
  fun HasBeans() : bool {
    return $;
  }

  fun HasWater() : bool {
    return $;
  }

  fun HeaterWorks() : bool {
    return $;
  }
}
`,"../demos/espresso/PSrc/CoffeeMakerControlPanel.p":`// Coffee maker: users press controls while sensors report heating, grinding, and brewing.
// The safety rule checks that brewing starts only in a valid state.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

/* Events used by the user to interact with the control panel of the Coffee Machine */
// event: make espresso button pressed
event EspressoButtonPressed;
// event: steamer button turned off
event SteamerButtonOff;
// event: steamer button turned on
event SteamerButtonOn;
// event: door opened to empty grounds
event OpenGroundsDoor;
// event: door closed after emptying grounds
event CloseGroundsDoor;
// event: reset coffee maker button pressed
event ResetCoffeeMaker;
//event: error message from panel to the user
event CoffeeMakerError: CoffeeMakerState;
//event: coffee machine is ready
event CoffeeMakerReady;
// event: coffee machine user
event CoffeeMachineUser: machine;

// enum to represent the state of the coffee maker
enum CoffeeMakerState {
  NotWarmedUp,
  Ready,
  NoBeansError,
  NoWaterError,
  HeaterError
}

/*
CoffeeMakerControlPanel acts as the interface between the CoffeeMaker and User
It converts the inputs from the user to appropriate inputs to the CoffeeMaker and sends responses to
the user.
*/
machine CoffeeMakerControlPanel {
  var coffeeMaker: EspressoCoffeeMaker;
  var coffeeMakerState: CoffeeMakerState;
  var currentUser: machine;

  start state Init {
    entry {
      coffeeMakerState = NotWarmedUp;
      coffeeMaker = new EspressoCoffeeMaker(this);
      WaitForUser();
      goto WarmUpCoffeeMaker;
    }
  }

  // block until a user shows up
  fun WaitForUser() {
    receive {
      case CoffeeMachineUser: (user: machine) {
        currentUser = user;
      }
    }
  }

  state WarmUpCoffeeMaker {
    entry {
      // inform the specification about current state of the coffee maker
      announce InWarmUpState;

      BeginHeatingCoffeeMaker();
    }

    on WarmUpCompleted goto CoffeeMakerReady;

    on WarmerError goto EncounteredError with {
      coffeeMakerState = HeaterError;
      print "The heater is broken! Please repair it and reset the machine!";
    }

    // grounds door is opened or closed will handle it later after the coffee maker has warmed up
    defer OpenGroundsDoor, CloseGroundsDoor;
    // ignore these inputs from users until the maker has warmed up.
    ignore EspressoButtonPressed, SteamerButtonOff, SteamerButtonOn, ResetCoffeeMaker;
    // ignore these errors and responses as they could be from previous state
    ignore BeansDepleted, WaterDepleted, GrindBeansCompleted;
  }

  state CoffeeMakerReady {
    entry {
      // inform the specification about current state of the coffee maker
      announce InReadyState;

      coffeeMakerState = Ready;
      send currentUser, CoffeeMakerReady;
    }

    on OpenGroundsDoor goto CoffeeMakerDoorOpened;
    on EspressoButtonPressed goto CoffeeMakerRunGrind;
    on SteamerButtonOn goto CoffeeMakerRunSteam;

    // ignore these out of order commands, these must have happened because of an error
    // from user or sensor
    ignore SteamerButtonOff, CloseGroundsDoor;

    // ignore commands and errors as they are from previous state
    ignore WarmUpCompleted, ResetCoffeeMaker, BeansDepleted, WaterDepleted;
  }

  state CoffeeMakerRunGrind {
    entry {
      // inform the specification about current state of the coffee maker
      announce InBeansGrindingState;

      GrindBeans();
    }

    on BeansDepleted goto EncounteredError with {
      coffeeMakerState = NoBeansError;
      print "No beans to grind! Please refill beans and reset the machine!";
    }

    on WaterDepleted goto EncounteredError with {
      coffeeMakerState = NoWaterError;
      print "No Water! Please refill water and reset the machine!";
    }

    on GrindBeansCompleted goto CoffeeMakerRunEspresso;

    defer OpenGroundsDoor, CloseGroundsDoor, EspressoButtonPressed;

    // Can't make steam while we are making espresso
    ignore SteamerButtonOn, SteamerButtonOff;

    // ignore commands that are old or cannot be handled right now
    ignore WarmUpCompleted, ResetCoffeeMaker;
  }

  state CoffeeMakerRunEspresso {
    entry {
      // inform the specification about current state of the coffee maker
      announce InCoffeeBrewingState;

      StartEspresso();
    }

    on EspressoCompleted goto CoffeeMakerReady with {
      send currentUser, EspressoCompleted;
    }

    on WaterDepleted goto EncounteredError with {
      coffeeMakerState = NoWaterError;
      print "No Water! Please refill water and reset the machine!";
    }

    // the user commands will be handled next after finishing this espresso
    defer OpenGroundsDoor, CloseGroundsDoor, EspressoButtonPressed;

    // Can't make steam while we are making espresso
    ignore SteamerButtonOn, SteamerButtonOff;

    // ignore old commands and cannot reset when making coffee
    ignore WarmUpCompleted, ResetCoffeeMaker;
  }

  state CoffeeMakerRunSteam {
    entry {
      StartSteamer();
    }

    on SteamerButtonOff  goto CoffeeMakerReady with {
      StopSteamer();
    }

    on WaterDepleted goto EncounteredError with {
      coffeeMakerState = NoWaterError;
      print "No Water! Please refill water and reset the machine!";
    }

    // user might have cleaned grounds while steaming
    defer OpenGroundsDoor, CloseGroundsDoor;

    // can't make espresso while we are making steam
    ignore EspressoButtonPressed, SteamerButtonOn;
  }

  state CoffeeMakerDoorOpened {
    on CloseGroundsDoor do {
      assert coffeeMakerState != NotWarmedUp;
      assert coffeeMakerState == Ready;
      goto CoffeeMakerReady;
    }

    // grounds door is open cannot handle these requests just ignore them
    ignore EspressoButtonPressed, SteamerButtonOn, SteamerButtonOff;

    // ignore errors from an earlier steam request; the door was opened after it finished
    ignore BeansDepleted, WaterDepleted;
  }

  state EncounteredError {
    entry {
      // inform the specification about current state of the coffee maker
      announce ErrorHappened;

      // send the error message to the client
      send currentUser, CoffeeMakerError, coffeeMakerState;
    }

    on ResetCoffeeMaker goto WarmUpCoffeeMaker with {
      // inform the specification about current state of the coffee maker
      announce ResetPerformed;
    }

    // error, ignore these requests until reset.
    ignore EspressoButtonPressed, SteamerButtonOn, SteamerButtonOff,
    OpenGroundsDoor, CloseGroundsDoor, WarmUpCompleted, EspressoCompleted, GrindBeansCompleted;

    // ignore other simultaneous errors
    ignore BeansDepleted, WaterDepleted;
  }

  fun BeginHeatingCoffeeMaker() {
    // send an event to maker to start warming
    send coffeeMaker, WarmUpRequest;
  }

  fun StartSteamer() {
    // send an event to maker to start steaming
    send coffeeMaker, StartSteamerRequest;
  }

  fun StopSteamer() {
    // send an event to maker to stop steaming
    // snappea-lint: allow unchecked-event -- the model has no steamer state to change; the real maker stops the steamer here
    send coffeeMaker, StopSteamerRequest;
  }

  fun GrindBeans() {
    // send an event to maker to grind beans
    send coffeeMaker, GrindBeansRequest;
  }

  fun StartEspresso() {
    // send an event to maker to start espresso
    send coffeeMaker, StartEspressoRequest;
  }
}
`,"../demos/espresso/PSrc/EspressoMachineModules.p":`// Coffee maker: users press controls while sensors report heating, grinding, and brewing.
// The safety rule checks that brewing starts only in a valid state.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

module EspressoMachine = {
  CoffeeMakerControlPanel, EspressoCoffeeMaker
}
;
`,"../demos/espresso/PTst/TestDrivers.p":`// Coffee maker: users press controls while sensors report heating, grinding, and brewing.
// The safety rule checks that brewing starts only in a valid state.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

machine TestWithSaneUser {
  start state Init {
    entry {
      // create a sane user
      new SaneUser(new CoffeeMakerControlPanel());
    }
  }
}

machine TestWithCrazyUser {
  start state Init {
    entry {
      // create a crazy user
      new CrazyUser((coffeeMaker = new CoffeeMakerControlPanel(), nOps = 5));
    }
  }
}

// Parameters for comprehensive testing scenarios
param nOps : int;
param waterLevel : int;
param beanLevel : int;
param enableSteamer : bool;
param cleaningMode : bool;

machine TestWithConfig {
  start state Init {
    entry {
      // create a crazy user
      new CrazyUser((coffeeMaker = new CoffeeMakerControlPanel(), nOps = nOps));
    }
  }
}

// Test driver with resource constraints (water and bean levels)
machine TestWithResourceConstraints {
  start state Init {
    entry {
      var coffeeMaker: CoffeeMakerControlPanel;
      coffeeMaker = new CoffeeMakerControlPanel();

      if (waterLevel > 0 && beanLevel > 0) {
        new SaneUser(coffeeMaker);
      }
      else {
        new CrazyUser((coffeeMaker = coffeeMaker, nOps = 2));
      }
    }
  }
}

// Test driver with mixed configurations
machine TestWithMixedConfiguration {
  start state Init {
    entry {
      var coffeeMaker: CoffeeMakerControlPanel;
      coffeeMaker = new CoffeeMakerControlPanel();

      if (cleaningMode) {
        new CrazyUser((coffeeMaker = coffeeMaker, nOps = 3));
      }
      else if (enableSteamer) {
        new SteamerTestUser(coffeeMaker);
      }
      else {
        new SaneUser(coffeeMaker);
      }
    }
  }
}
`,"../demos/espresso/PTst/TestScripts.p":`// Coffee maker: users press controls while sensors report heating, grinding, and brewing.
// The safety rule checks that brewing starts only in a valid state.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

test tcSaneUserUsingCoffeeMachine [main=TestWithSaneUser]:
assert EspressoMachineModesOfOperation in (union {
  TestWithSaneUser
}
, EspressoMachine, Users);

test tcCrazyUserUsingCoffeeMachine [main=TestWithCrazyUser]:
assert EspressoMachineModesOfOperation in (union {
  TestWithCrazyUser
}
, EspressoMachine, Users);

// BASIC PARAMETER TESTS

// test with a parameterized number of operations for the crazy user
test param (nOps in [4, 5, 6]) tcCrazyUserParamOps [main=TestWithConfig]:
assert EspressoMachineModesOfOperation in (union EspressoMachine, Users, {
  TestWithConfig
}
);

// MULTI-PARAMETER TESTS

// The spec follows one coffee machine's modes, so each test drives a single machine.
// Two machines would interleave their announcements and look like one machine
// skipping modes.

// Test resource constraints with different levels
test param (waterLevel in [0, 25, 50, 100], beanLevel in [0, 25, 50]) tcResourceConstraints [main=TestWithResourceConstraints]:
assert EspressoMachineModesOfOperation in (union EspressoMachine, Users, {
  TestWithResourceConstraints
}
);

// BOOLEAN PARAMETER TESTS

// Test boolean configurations
test param (enableSteamer in [true, false], cleaningMode in [true, false]) tcBooleanConfigs [main=TestWithMixedConfiguration]:
assert EspressoMachineModesOfOperation in (union EspressoMachine, Users, {
  TestWithMixedConfiguration, SteamerTestUser
}
);
`,"../demos/espresso/PTst/Users.p":`// Coffee maker: users press controls while sensors report heating, grinding, and brewing.
// The safety rule checks that brewing starts only in a valid state.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

/*
A SaneUser who knows how to use the CoffeeMaker
*/
machine SaneUser {
  var coffeeMakerPanel: CoffeeMakerControlPanel;
  var cups: int;
  start state Init {
    entry (coffeeMaker: CoffeeMakerControlPanel) {
      coffeeMakerPanel = coffeeMaker;
      // inform control panel that I am the user
      send coffeeMakerPanel, CoffeeMachineUser, this;
      // want to make 2 cups of espresso
      cups = 2;

      goto LetsMakeCoffee;
    }
  }

  state LetsMakeCoffee {
    entry {
      while (cups > 0)
      {
        // lets wait for coffee maker to be ready
        WaitForCoffeeMakerToBeReady();

        // press Espresso button
        PerformOperationOnCoffeeMaker(coffeeMakerPanel, CM_PressEspressoButton);

        // check the status of the machine
        receive {
          case EspressoCompleted: {
            // lets make the next coffee
            cups = cups - 1;
          }

          case CoffeeMakerError: (status: CoffeeMakerState){
            // lets fill the beans or water and reset the machine
            // and go back to making espresso
            PerformOperationOnCoffeeMaker(coffeeMakerPanel, CM_PressResetButton);
          }
        }
      }

      // I am a good user so I will clear the coffee grounds before leaving.
      PerformOperationOnCoffeeMaker(coffeeMakerPanel, CM_ClearGrounds);

      // am done, let me exit
      raise halt;
    }
  }
}

enum CoffeeMakerOperations {
  CM_PressEspressoButton,
  CM_PressSteamerButton,
  CM_PressResetButton,
  CM_ClearGrounds
}

/*
A crazy user who gets excited by looking at a coffee machine and starts stress testing the machine
by pressing all sorts of random button and opening/closing doors
*/
// TODO: We do not support global constants currently, they can be encoded using global functions.

machine CrazyUser {
  var coffeeMakerPanel: CoffeeMakerControlPanel;
  var numOperations: int;
  start state StartPressingButtons {
    entry (config: (coffeeMaker: CoffeeMakerControlPanel, nOps: int)) {
      var pickedOps: CoffeeMakerOperations;

      numOperations = config.nOps;
      coffeeMakerPanel = config.coffeeMaker;

      // inform control panel that I am the user
      send coffeeMakerPanel, CoffeeMachineUser, this;

      while(numOperations > 0)
      {
        pickedOps = PickRandomOperationToPerform();
        PerformOperationOnCoffeeMaker(coffeeMakerPanel, pickedOps);
        numOperations = numOperations - 1;
      }
    }

    // I will ignore all the responses from the coffee maker
    ignore CoffeeMakerError, EspressoCompleted, CoffeeMakerReady;
  }

  // Pick a random enum value (hacky work around)
  // Currently, the choose operation does not support choose over enum value
  fun PickRandomOperationToPerform() : CoffeeMakerOperations {
    var op_i: int;
    op_i = choose(4);
    if(op_i == 0)
    return CM_PressEspressoButton;
    else if(op_i == 1)
    return CM_PressSteamerButton;
    else if(op_i == 2)
    return CM_PressResetButton;
    else
    return CM_ClearGrounds;
  }
}

// Specialized user for testing steamer functionality
machine SteamerTestUser {
  var coffeeMakerPanel: CoffeeMakerControlPanel;

  start state Init {
    entry (coffeeMaker: CoffeeMakerControlPanel) {
      coffeeMakerPanel = coffeeMaker;
      send coffeeMakerPanel, CoffeeMachineUser, this;
      goto TestSteamer;
    }
  }

  state TestSteamer {
    entry {
      // Test steamer operations specifically, once the machine has warmed up
      WaitForCoffeeMakerToBeReady();
      PerformOperationOnCoffeeMaker(coffeeMakerPanel, CM_PressSteamerButton);

      receive {
        case CoffeeMakerReady: {
          // Continue with espresso after steamer test
          PerformOperationOnCoffeeMaker(coffeeMakerPanel, CM_PressEspressoButton);
        }

        case CoffeeMakerError: (status: CoffeeMakerState) {
          // Reset and try again
          PerformOperationOnCoffeeMaker(coffeeMakerPanel, CM_PressResetButton);
        }
      }
    }

    // later replies arrive after the test is done with the machine
    ignore EspressoCompleted, CoffeeMakerError, CoffeeMakerReady;
  }
}

/* Function to perform an operation on the CoffeeMaker */
fun PerformOperationOnCoffeeMaker(coffeeMakerCP: CoffeeMakerControlPanel, CM_Ops: CoffeeMakerOperations)
{
  if(CM_Ops == CM_PressEspressoButton) {
    send coffeeMakerCP, EspressoButtonPressed;
  }

  else if(CM_Ops == CM_PressSteamerButton) {
    send coffeeMakerCP, SteamerButtonOn;
    // wait for some time and then release the button
    send coffeeMakerCP, SteamerButtonOff;
  }

  else if(CM_Ops == CM_ClearGrounds)
  {
    send coffeeMakerCP, OpenGroundsDoor;
    // empty ground and close the door
    send coffeeMakerCP, CloseGroundsDoor;
  }

  else // CM_PressResetButton
  {
    send coffeeMakerCP, ResetCoffeeMaker;
  }
}

fun WaitForCoffeeMakerToBeReady() {
  receive {
    case CoffeeMakerReady: {
    }

    case CoffeeMakerError: (status: CoffeeMakerState){
      raise halt;
    }
  }
}

module Users = {
  SaneUser, CrazyUser
}
;
`,"../demos/hello/LostUpdate.p":`// Two clients each add one to a shared counter. The final value should be 2.
// Read and write are separate messages: another client can read before we write.
event ReadValue: Client;
event ValueRead: int;
event WriteValue: int;
event ClientFinished;
event ReadFinalValue: Main;

machine Counter {
  // P initializes integers to 0. Each machine owns its own variables.
  var value: int;

  start state Serving {
    on ReadValue do (client: Client) {
      send client, ValueRead, value;
    }

    // This overwrites the value; it does not add to it.
    on WriteValue do (newValue: int) {
      value = newValue;
    }

    on ReadFinalValue do (testHarness: Main) {
      send testHarness, ValueRead, value;
    }
  }
}

// Each client reads once, then writes back the value it saw plus one.
// Reading and writing are separate scheduler steps: the read may become stale.
machine Client {
  var counter: Counter;
  var owner: Main;
  var rememberedValue: int;

  start state Reading {
    entry (input: (counter: Counter, owner: Main)) {
      counter = input.counter;
      owner = input.owner;
      send counter, ReadValue, this;
    }

    on ValueRead do (replyValue: int) {
      rememberedValue = replyValue;
      goto Writing;
    }
  }

  state Writing {
    entry {
      // Another client may have read the same value before this write arrives.
      send counter, WriteValue, rememberedValue + 1;
      send owner, ClientFinished;
      goto Finished;
    }
  }

  state Finished { }
}

machine Main {
  var counter: Counter;
  var finishedClients: int;

  start state Init {
    entry {
      counter = new Counter();
      new Client((counter = counter, owner = this));
      new Client((counter = counter, owner = this));
    }

    on ClientFinished do {
      finishedClients = finishedClients + 1;
      if (finishedClients == 2) {
        // snappea-lint: allow unplanned-driver-stage -- this demo is about a safety bug; the clients always finish
        send counter, ReadFinalValue, this;
        goto Verify;
      }
    }
  }

  state Verify {
    on ValueRead do (finalValue: int) {
      // The rule describes the intended result, not how to implement it.
      assert finalValue == 2, format("expected 2 increments, counter is {0}", finalValue);
    }
  }
}

// The harness creates two clients, waits for completion, then checks the rule.
// A design fix: send one Increment event and let Counter add 1 in its handler.
// snappea-lint: allow no-progress-spec -- this demo is about a safety bug; the clients always finish
test tcTwoClients [main=Main]: { Main, Counter, Client };
`,"../demos/paxos/PSpec/common.p":`// Paxos: proposers seek promises, then acceptance from a majority. Learners observe the
// chosen value; the agreement rule rejects conflicting decisions.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

// Unreliably send event \`e\` with payload \`p\` to every \`target\`
fun UnreliableBroadcast(target_machines: set[machine], e: event, payload: any) {
  var i: int;
  while (i < sizeof(target_machines)) {
    if (choose()) {
      send target_machines[i], e, payload;
    }

    i = i + 1;
  }
}

// Unreliably send event \`e\` with payload \`p\` to every \`target\`, potentially multiple times
fun UnreliableBroadcastMulti(target_machines: set[machine], e: event, payload: any) {
  var i: int;
  var n: int;
  var k: int;

  while (i < sizeof(target_machines)) {
    // Each message is sent \`k\` is that number of times
    k = choose(3);
    // Times we've sent the packet so far
    n = 0;
    while (n < k) {
      send target_machines[i], e, payload;
      n = n + 1;
    }

    i = i + 1;
  }
}

// Reliably send event \`e\` with payload \`p\` to every \`target\`
fun ReliableBroadcast(target_machines: set[machine], e: event, payload: any) {
  var i: int;
  while (i < sizeof(target_machines)) {
    send target_machines[i], e, payload;
    i = i + 1;
  }
}

// Reliably send event \`e\` with payload \`p\` to a majority of \`target\`. Unreliable send to
// remaining, potentially multiple times.
fun ReliableBroadcastMajority(target_machines: set[machine], e: event, payload: any) {
  var i: int;
  var n: int;
  var k: int;
  var majority: int;

  majority = sizeof(target_machines) / 2 + 1;

  while (i < sizeof(target_machines)) {
    // Each message is sent \`k\` is that number of times
    k = 1;
    if (i >= majority) {
      k = choose(3);
    }

    // Times we've sent the packet so far
    n = 0;
    while (n < k) {
      send target_machines[i], e, payload;
      n = n + 1;
    }

    i = i + 1;
  }
}
`,"../demos/paxos/PSpec/spec.p":`// Paxos: proposers seek promises, then acceptance from a majority. Learners observe the
// chosen value; the agreement rule rejects conflicting decisions.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

// This safety spec ensures that the value that was taught never changes (though it can be
// taught multiple times)
spec OneValueTaught observes Learn {
  var decided: int;

  start state Init {
    entry {
      decided = -1;
    }

    // snappea-lint: allow unused-payload-field -- agreement is about the value, whatever ballot chose it
    on Learn do (payload: (ballot: Ballot, value: Value)) {
      assert(payload.value != -1);
      if (decided != -1) {
        assert(decided == payload.value);
      }

      decided = payload.value;
    }
  }
}
`,"../demos/paxos/PSrc/acceptor.p":`// Paxos: proposers seek promises, then acceptance from a majority. Learners observe the
// chosen value; the agreement rule rejects conflicting decisions.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

type Ballot = int;
type Value = int;

type PrepareRequestData = (proposer: Proposer, ballotNumber: Ballot, value: Value);
event PrepareRequest: PrepareRequestData;
type PrepareResponseData = (acceptor: Acceptor, promised: Ballot, acceptedValue: Value, acceptedBallot: Ballot);
event PrepareResponse: PrepareResponseData;
type AcceptRequestData = (proposer: Proposer, ballotNumber: Ballot, value: Value);
event AcceptRequest: AcceptRequestData;
type AcceptResponseData = (acceptor: Acceptor, accepted: Ballot);
event AcceptResponse: AcceptResponseData;

// The acceptor role in Paxos (see proposer.p for more details).
machine Acceptor {
  var n_prepared: Ballot;

  var acceptedValue: Value;
  var acceptedBallot: Ballot;

  start state Init {
    entry {
      n_prepared = -1;
      acceptedValue = -1;
      acceptedBallot = -1;
      goto Accept;
    }
  }

  state Accept {
    // When we get a prepare request, we promise not to accept any prepare requests with a lower ballot number, and return any
    //  proposed value we've accepted, if any.
    on PrepareRequest do (request: PrepareRequestData) {
      if (request.ballotNumber > n_prepared) {
        send request.proposer, PrepareResponse, (acceptor = this, promised = request.ballotNumber, acceptedValue = acceptedValue, acceptedBallot = acceptedBallot);
        n_prepared = request.ballotNumber;
        // print format("{0}: ({1}:{2}, {3})", this, acceptedBallot, acceptedValue, n_prepared);
      }

      // As an optimization, we could send a NACK here to let the proposer know we got its message, allowing it to tell the difference
      //  between losing it's proposal and packet loss. It's just an optimization, so we don't do it yet.
    }

    // Once a proposer has been made the 'leader', it sends us a proposed value. To avoid accepting values from old leaders, we simply
    //  discard any messages with ballot numbers lower than the one we prepared.
    on AcceptRequest do (request: AcceptRequestData) {
      if (request.ballotNumber >= n_prepared) {
        acceptedValue = request.value;
        acceptedBallot = request.ballotNumber;
        // Treat accepting as "prepare, accept" the way that Lamport does in Part Time Parliament (but not in Paxos Made Simple)
        //  See https://brooker.co.za/blog/2021/11/16/paxos.html and https://stackoverflow.com/questions/29880949/contradiction-in-lamports-paxos-made-simple-paper
        n_prepared = request.ballotNumber;

        send request.proposer, AcceptResponse, (acceptor = this, accepted = request.ballotNumber);
      }

      // Same story with NACKs here.
    }
  }
}
`,"../demos/paxos/PSrc/learner.p":`// Paxos: proposers seek promises, then acceptance from a majority. Learners observe the
// chosen value; the agreement rule rejects conflicting decisions.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

event Learn: (ballot: Ballot, value: Value);

// The learner role in Paxos (see proposer.p for more details).
machine Learner {
  var learned_value: Value;

  start state Init {
    entry {
      learned_value = -1;
      goto Learn;
    }
  }

  state Learn {
    on Learn do (payload: (ballot: Ballot, value: Value)) {
      assert(payload.value != -1);
      // This check is a belt-and-braces with the spec, but it's a useful piece of sanity
      assert((learned_value == -1) || (learned_value == payload.value));
      learned_value = payload.value;
    }
  }
}
`,"../demos/paxos/PSrc/proposer.p":`// Paxos: proposers seek promises, then acceptance from a majority. Learners observe the
// chosen value; the agreement rule rejects conflicting decisions.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

type ProposerConfig = (acceptors: set[Acceptor], learners: set[Learner], valueToPropose: int, proposerId: int);

// snappea-lint: allow no-progress-spec -- Paxos does not promise progress when proposers compete
machine Proposer {
  var acceptors: set[Acceptor];
  var learners: set[Learner];

  // The ballot number we use for the prepares and accepts that this proposer sends out
  var ballotNumber: Ballot;
  var highestAcceptedBallot: Ballot;
  var valueToPropose: Value;

  // A number equal to a quorum: more than half the acceptors
  var majority: int;
  // Acceptors we have received prepare ACKs from. This is a set rather than a counter to deal with the
  //  fact that messages can be delivered multiple times in our network model.
  var prepareAcknowledgements: set[Acceptor];
  // Acceptors we have received accept ACKs from.
  var acceptAcknowledgements: set[Acceptor];

  start state Init {
    entry (config : ProposerConfig) {
      acceptors = config.acceptors;
      learners = config.learners;
      // For now, use our id as a ballot number
      ballotNumber = config.proposerId;
      valueToPropose = config.valueToPropose;
      majority = sizeof(acceptors) / 2 + 1;
      goto Prepare;
    }
  }

  // Phase 1, prepare
  state Prepare {
    entry {
      var acceptor: Acceptor;
      highestAcceptedBallot = -1;
      // Step 1a is to fire our proposal at every acceptor
      // ReliableBroadcastMajority(acceptors, PrepareRequest, (proposer = this, ballotNumber = ballotNumber, v = valueToPropose));
      foreach (acceptor in acceptors) {
        send acceptor, PrepareRequest, (proposer = this, ballotNumber = ballotNumber, value = valueToPropose);
      }
    }

    on PrepareResponse do (response: PrepareResponseData) {
      // The acceptors then get back to us, saying they have promised our proposal; an
      // acceptor that will not promise does not reply
      assert response.promised == ballotNumber, format("promise for ballot {0}, but we proposed {1}", response.promised, ballotNumber);
      // If this acceptor has already accepted a proposal, we drop the one we're proposing and drive that forward instead.
      if (response.acceptedBallot > highestAcceptedBallot) {
        highestAcceptedBallot = response.acceptedBallot;
        valueToPropose = response.acceptedValue;
      }

      // Add this acceptor to the set of acceptors who have ACKed our proposal
      prepareAcknowledgements += (response.acceptor);
      // If more than half the acceptors have ACKed our proposal, we've been elected 'leader' and its time to move to phase 2
      if (sizeof(prepareAcknowledgements) >= majority) {
        goto Accept;
      }
    }
  }

  // Phase 2, accept
  state Accept {
    entry {
      // We start the accept phase by firing off our accept requests at the acceptors
      // ReliableBroadcastMajority(acceptors, AcceptRequest, (proposer = this, ballotNumber = ballotNumber, v = valueToPropose));
      var acceptor: Acceptor;
      foreach (acceptor in acceptors) {
        send acceptor, AcceptRequest, (proposer = this, ballotNumber = ballotNumber, value = valueToPropose);
      }
    }

    // Then get responses from the acceptors
    on AcceptResponse do (response: AcceptResponseData) {
      // an acceptor that will not accept our ballot does not reply
      assert response.accepted == ballotNumber, format("accept for ballot {0}, but we proposed {1}", response.accepted, ballotNumber);
      // Add this acceptor to the set that have accepted our value
      acceptAcknowledgements += (response.acceptor);
      // And when more than half agree, it's been decided and it's time to teach
      if (sizeof(acceptAcknowledgements) >= majority) {
        goto Teach;
      }
    }

    // Stale prepares can be safely ignored
    ignore PrepareResponse;
  }

  // Phase 3, teaching.
  // We diverge a little from the paper here, which puts the acceptors in the teacher role. Doing it here adds a round-trip,
  //  but makes the learners much simpler (they just accept whatever is thrown at them).
  state Teach {
    entry {
      // ReliableBroadcast(learners, Learn, (v=valueToPropose,));
      var learner: Learner;
      foreach (learner in learners) {
        send learner, Learn, (ballot=ballotNumber, value=valueToPropose);
      }
    }

    // At this point it's safe to ignore every message
    ignore AcceptResponse;
    ignore PrepareResponse;
  }
}

module Paxos = {
  Proposer, Acceptor, Learner
}
;
`,"../demos/paxos/PTst/test.p":`// Paxos: proposers seek promises, then acceptance from a majority. Learners observe the
// chosen value; the agreement rule rejects conflicting decisions.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

test testBasicPaxos3on5 [main = BasicPaxos3on5]:
assert OneValueTaught in (union Paxos, {
  BasicPaxos3on5
}
);

test testBasicPaxos3on3 [main = BasicPaxos3on3]:
assert OneValueTaught in (union Paxos, {
  BasicPaxos3on3
}
);

test testBasicPaxos3on1 [main = BasicPaxos3on1]:
assert OneValueTaught in (union Paxos, {
  BasicPaxos3on1
}
);

test testBasicPaxos2on3 [main = BasicPaxos2on3]:
assert OneValueTaught in (union Paxos, {
  BasicPaxos2on3
}
);

test testBasicPaxos2on2 [main = BasicPaxos2on2]:
assert OneValueTaught in (union Paxos, {
  BasicPaxos2on2
}
);

test testBasicPaxos1on1 [main = BasicPaxos1on1]:
assert OneValueTaught in (union Paxos, {
  BasicPaxos1on1
}
);

type PaxosConfigData = (n_proposers: int, n_acceptors: int, n_learners: int);

event PaxosConfig: (quorum: int);

fun SetupPaxos(config: PaxosConfigData) {
  var i: int;
  var proposers: set[Proposer];
  var acceptors: set[Acceptor];
  var learners: set[Learner];

  var proposerCfg: ProposerConfig;

  announce PaxosConfig, (quorum = config.n_acceptors / 2 + 1,);

  i = 0;
  while (i < config.n_acceptors) {
    i = i + 1;
    acceptors += (new Acceptor());
  }

  i = 0;
  while (i < config.n_learners) {
    i = i + 1;
    learners += (new Learner());
  }

  i = 0;
  while (i < config.n_proposers) {
    i = i + 1;
    proposerCfg = (acceptors = acceptors, learners = learners, valueToPropose = i + 100 + choose(50), proposerId = i + choose(50));
    proposers += (new Proposer(proposerCfg));
  }
}

machine BasicPaxos3on5 {
  start state Init {
    entry {
      var config: PaxosConfigData;
      config = (n_proposers = 3, n_acceptors = 5, n_learners = 1);
      SetupPaxos(config);
    }
  }
}

machine BasicPaxos3on3 {
  start state Init {
    entry {
      var config: PaxosConfigData;
      config = (n_proposers = 3, n_acceptors = 3, n_learners = 1);
      SetupPaxos(config);
    }
  }
}

machine BasicPaxos3on1 {
  start state Init {
    entry {
      var config: PaxosConfigData;
      config = (n_proposers = 3, n_acceptors = 1, n_learners = 1);
      SetupPaxos(config);
    }
  }
}

machine BasicPaxos2on3 {
  start state Init {
    entry {
      var config: PaxosConfigData;
      config = (n_proposers = 2, n_acceptors = 3, n_learners = 1);
      SetupPaxos(config);
    }
  }
}

machine BasicPaxos2on2 {
  start state Init {
    entry {
      var config: PaxosConfigData;
      config = (n_proposers = 2, n_acceptors = 2, n_learners = 1);
      SetupPaxos(config);
    }
  }
}

machine BasicPaxos1on1 {
  start state Init {
    entry {
      var config: PaxosConfigData;
      config = (n_proposers = 1, n_acceptors = 1, n_learners = 1);
      SetupPaxos(config);
    }
  }
}

machine BasicPaxos4on4 {
  start state Init {
    entry {
      var config: PaxosConfigData;
      config = (n_proposers = 4, n_acceptors = 4, n_learners = 1);
      SetupPaxos(config);
    }
  }
}
`,"../demos/raft/PSpec/LivenessClientsDone.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Progress: every client the test starts eventually finishes its workload.

// The View announces how many clients it starts before starting any of them.
event ClientsPlanned: int;

spec LivenessClientsDone observes ClientsPlanned, ClientFinishedMonitor {
  var planned: int;
  var finishedClients: set[Client];

  start cold state NoClients {
    on ClientsPlanned do (n: int) {
      assert n > 0, "a test must start at least one client";
      planned = n;
      goto ClientsActive;
    }
    on ClientFinishedMonitor do (c: Client) {
      assert false, format("client {0} finished, but no clients were planned", c);
    }
  }

  hot state ClientsActive {
    on ClientFinishedMonitor do (c: Client) {
      assert !(c in finishedClients), format("client {0} finished twice", c);
      finishedClients += (c);
      if (sizeof(finishedClients) == planned) {
        goto AllClientsDone;
      }
    }
  }

  cold state AllClientsDone {
    on ClientFinishedMonitor do (c: Client) {
      assert false, format("client {0} finished after all {1} planned clients were done", c, planned);
    }
  }
}
`,"../demos/raft/PSpec/LivenessProgress.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

type RequestMetadata = (client: machine, transactionId: int);

spec LivenessProgress observes ClientWaitingResponse, ClientGotResponse {
  var clientRequests: set[RequestMetadata];

  start state Init {
    entry {
      clientRequests = default(set[RequestMetadata]);
      goto Done;
    }
  }

  hot state PendingRequestsExist {
    on ClientWaitingResponse do (payload: RequestMetadata) {
      clientRequests += ((client=payload.client, transactionId=payload.transactionId));
    }

    on ClientGotResponse do (payload: RequestMetadata) {
      clientRequests -= ((client=payload.client, transactionId=payload.transactionId));
      if (sizeof(clientRequests) == 0) {
        goto Done;
      }
    }
  }

  cold state Done {
    on ClientWaitingResponse do (payload: RequestMetadata) {
      clientRequests += ((client=payload.client, transactionId=payload.transactionId));
      goto PendingRequestsExist;
    }
  }
}
`,"../demos/raft/PSpec/SafetyLeaderCompleteness.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

spec SafetyLeaderCompleteness observes BecomeLeader {
  // Raft's Leader Completeness: an entry committed in a term is in the log of every
  // leader of a later term. Each committed entry maps to the term of the first leader
  // seen to have committed it: it was committed in that term or earlier. A leader of an
  // earlier term (elected late, from delayed votes) need not have it.
  var committedLogs: map[ServerLog, int];

  start state Init {
    entry {
      committedLogs = default(map[ServerLog, int]);
      goto MonitoringLeaderChange;
    }
  }

  state MonitoringLeaderChange {
    on BecomeLeader do (payload: (term:int, leader:Server, log: seq[ServerLog], commitIndex: int)) {
      var i: int;
      var e: ServerLog;
      // every entry committed by an earlier term must be in the new leader's log
      foreach (e in keys(committedLogs)) {
        assert committedLogs[e] >= payload.term || e in payload.log,
        format("{0} was committed by term {1} but is not in the log of the leader of term {2}", e, committedLogs[e], payload.term);
      }

      // record the entries this leader has committed, by the earliest term seen
      i = 0;
      while (i <= payload.commitIndex) {
        if (!(payload.log[i] in committedLogs) || payload.term < committedLogs[payload.log[i]]) {
          committedLogs[payload.log[i]] = payload.term;
        }
        i = i + 1;
      }
    }
  }
}
`,"../demos/raft/PSpec/SafetyLogMatching.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

spec SafetyLogMatching observes NotifyLog {
  // Raft's Log Matching: if two logs hold the same entry at an index, they agree on every
  // entry before it. Compares the latest log each server reported.
  var allLogs: map[Server, seq[ServerLog]];

  start state MonitorLogUpdates {
    entry {
      allLogs = default(map[Server, seq[ServerLog]]);
    }

    on NotifyLog do (payload: (server: Server, log: seq[ServerLog])) {
      var other: Server;
      allLogs[payload.server] = payload.log;
      foreach (other in keys(allLogs)) {
        checkLogMatching(payload.server, other);
      }
    }
  }

  fun checkLogMatching(a: Server, b: Server) {
    var i: int;
    // the highest index where both logs hold the same entry
    i = sizeof(allLogs[a]) - 1;
    if (sizeof(allLogs[b]) < sizeof(allLogs[a])) {
      i = sizeof(allLogs[b]) - 1;
    }

    while (i >= 0 && allLogs[a][i] != allLogs[b][i]) {
      i = i - 1;
    }

    // every entry before it must match too
    while (i >= 0) {
      assert allLogs[a][i] == allLogs[b][i],
      format("logs of {0} and {1} share a later entry but differ at index {2}: {3} vs {4}", a, b, i, allLogs[a][i], allLogs[b][i]);
      i = i - 1;
    }
  }
}
`,"../demos/raft/PSpec/SafetyOneLeader.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

type BecomeLeaderData = (term:TermId, leader:Server, log: seq[ServerLog], commitIndex: LogIndex);
event BecomeLeader: BecomeLeaderData;

spec SafetyOneLeader observes BecomeLeader {
  // every (term, leader) pair announced so far
  var elected: set[(term: TermId, leader: Server)];
  start state Init {
    entry {
      elected = default(set[(term: TermId, leader: Server)]);
    }

    on BecomeLeader do (payload: BecomeLeaderData) {
      var prev: (term: TermId, leader: Server);
      foreach (prev in elected) {
        assert prev.term != payload.term || prev.leader == payload.leader,
        format("At term {0} there are multiple leaders: {1} and {2}.", payload.term, prev.leader, payload.leader);
      }

      elected += ((term=payload.term, leader=payload.leader));
    }
  }
}
`,"../demos/raft/PSpec/SafetyStateMachine.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

event EntryApplied: (logIndex: LogIndex, log: ServerLog);

// Raft's State Machine Safety: no two servers apply different entries at the same index.
spec SafetyStateMachine observes EntryApplied {
  var appliedEntries: map[LogIndex, ServerLog];
  start state MonitorEntryApplied {
    entry {
      appliedEntries = default(map[LogIndex, ServerLog]);
    }

    on EntryApplied do (payload: (logIndex: LogIndex, log: ServerLog)) {
      if (!(payload.logIndex in keys(appliedEntries))) {
        appliedEntries[payload.logIndex] = payload.log;
      }

      assert appliedEntries[payload.logIndex] == payload.log,
      format("Entry@{0}={1} applied before does not match with {2}", payload.logIndex, appliedEntries[payload.logIndex], payload.log);
    }
  }
}
`,"../demos/raft/PSpec/SafetySynchronization.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

// The cluster behaves like one key-value store: replaying the puts in the order of their
// first replies gives every get its answer. A put reply from any server means the put
// committed; later replies for the same request repeat it and are not replayed.
spec SafetySynchronization observes ClientPutRequest, ClientGetRequest, RaftGetResponse, RaftPutResponse {
  var store: map[KeyT, ValueT];
  var gets: map[Client, map[TransactionId, KeyT]];
  var puts: map[Client, map[TransactionId, (key: KeyT, value: ValueT)]];
  var answered: map[Client, set[TransactionId]];

  start state Listening {
    entry {
      store = default(map[KeyT, ValueT]);
      gets = default(map[Client, map[TransactionId, KeyT]]);
      puts = default(map[Client, map[TransactionId, (key: KeyT, value: ValueT)]]);
      answered = default(map[Client, set[TransactionId]]);
    }

    // a server forwards a request unchanged, so every copy records the same entry
    on ClientGetRequest do (payload: ClientGetRequestData) {
      noteClient(payload.client);
      gets[payload.client][payload.transactionId] = payload.key;
    }

    on ClientPutRequest do (payload: ClientPutRequestData) {
      noteClient(payload.client);
      puts[payload.client][payload.transactionId] = (key=payload.key, value=payload.value);
    }

    on RaftGetResponse do (payload: RaftGetResponseData) {
      var key: KeyT;
      assert payload.client in gets && payload.transactionId in gets[payload.client],
      format("get reply for transaction {0} of {1}, which sent no such get", payload.transactionId, payload.client);
      if (!(payload.transactionId in answered[payload.client])) {
        answered[payload.client] += (payload.transactionId);
        key = gets[payload.client][payload.transactionId];
        if (key in store) {
          assert payload.success && payload.value == store[key],
          format("get {0} by {1} of key {2}: expected value {3}, got found={4} value={5}", payload.transactionId, payload.client, key, store[key], payload.success, payload.value);
        }
        else {
          assert !payload.success,
          format("get {0} by {1} of key {2}: no answered put wrote it, got value {3}", payload.transactionId, payload.client, key, payload.value);
        }
      }
    }

    on RaftPutResponse do (payload: RaftPutResponseData) {
      assert payload.client in puts && payload.transactionId in puts[payload.client],
      format("put reply for transaction {0} of {1}, which sent no such put", payload.transactionId, payload.client);
      assert payload.key == puts[payload.client][payload.transactionId].key,
      format("put reply for key {0}, but the request wrote key {1}", payload.key, puts[payload.client][payload.transactionId].key);
      if (!(payload.transactionId in answered[payload.client])) {
        answered[payload.client] += (payload.transactionId);
        store[payload.key] = puts[payload.client][payload.transactionId].value;
      }
    }
  }

  fun noteClient(client: Client) {
    if (!(client in answered)) {
      answered[client] = default(set[TransactionId]);
      gets[client] = default(map[TransactionId, KeyT]);
      puts[client] = default(map[TransactionId, (key: KeyT, value: ValueT)]);
    }
  }
}
`,"../demos/raft/PSrc/Application.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

enum Op {
  PUT,
  GET
}

type KeyT = int;
type ValueT = int;
type Command = (op: Op, key: KeyT, value: ValueT);
type Result = (success: bool, value: ValueT);
type ExecutionResult = (newState: KVStore, result: Result);
type KVStore = map[KeyT, ValueT];

fun newStore(): KVStore {
  return default(KVStore);
}

fun executeGet(store: KVStore, key: KeyT): ExecutionResult {
  if (!(key in store)) {
    return (newState=store, result=(success=false, value=-1));
  }

  return (newState=store, result=(success=true, value=store[key]));
}

fun executePut(store: KVStore, key: KeyT, value: ValueT): ExecutionResult {
  store[key] = value;
  return (newState=store, result=(success=true, value=-1));
}
`,"../demos/raft/PSrc/Client.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

/*
* A client that uses the Raft cluster.
* The client sends a sequence of commands to the cluster.
* It does not move on the next command until it receives a response from the cluster.
* The client retries sending the command if a certain amount of heartbeats timeouts occur.
*/

// Client requests
type ClientRequestData = (transactionId: TransactionId, client: Client, cmd: Command, sender: Client);
type ClientPutRequestData = (transactionId: TransactionId, client: Client, key: KeyT, value: ValueT, sender: Client);
type ClientGetRequestData = (transactionId: TransactionId, client: Client, key: KeyT, sender: Client);
event ClientPutRequest: ClientPutRequestData;
event ClientGetRequest: ClientGetRequestData;
// event ClientRequest: ClientRequestData;
// The event of notifying the monitor that the client is waiting for a response
event ClientWaitingResponse: (client: Client, transactionId: int);
// The event of notifying the monitor that the client got a response for a transaction
event ClientGotResponse: (client: Client, transactionId: int);
// The event of notifying the monitor that the client finished
event ClientFinishedMonitor: Client;
// The event of notifying the view service that the client finished
event ClientFinished: Client;

machine Client {
  var worklist: seq[Command];
  var servers: set[machine];
  var ptr: int;
  var Id: int;
  var retries: int;
  var currentCmd: Command;
  var view: View;
  var timer: Timer;

  start state Init {
    entry (config: (viewService: View, servers: set[machine], requests: seq[Command])) {
      worklist = config.requests;
      servers = config.servers;
      view = config.viewService;
      timer = new Timer((user=this, timeoutEvent=HeartbeatTimeout));
      goto SendOne;
    }
  }

  state SendOne {
    entry {
      var cmd: Command;
      // print format("{0} is at {1}", this, ptr);
      // print format("Worklist {0}", worklist);
      if (sizeof(worklist) == ptr) {
        // if no more work to do, go to Done
        goto Done;
      }
      else {
        // get the current command and increase transaction id
        currentCmd = worklist[ptr];
        ptr = ptr + 1;
        Id = Id + 1;
        broadcastToCluster();
        goto WaitForResponse;
      }
    }
  }

  state WaitForResponse {
    entry {
      announce ClientWaitingResponse, (client=this, transactionId=Id);
      startTimer(timer);
      retries = 0;
    }

    on HeartbeatTimeout do {
      // print format("Client {0} timed out waiting for response {1}; current retries: {2}", this, Id, retries / 50);
      if (retries % 200 == 0) {
        // retries every 200 heartbeats
        broadcastToCluster();
      }

      retries = retries + 1;
      startTimer(timer);
    }

    on RaftGetResponse do (response: RaftGetResponseData) {
      handleResponse(response.transactionId);
    }

    on RaftPutResponse do (response: RaftPutResponseData) {
      handleResponse(response.transactionId);
    }
  }

  fun handleResponse(responseTransId: TransactionId) {
    if (responseTransId == Id) {
      announce ClientGotResponse, (client=this, transactionId=Id);
      retries = 0;
      goto SendOne;
    }
  }

  fun broadcastToCluster() {
    var s: machine;
    foreach (s in servers) {
      if (currentCmd.op == GET) {
        send s, ClientGetRequest, (transactionId=Id, client=this, key=currentCmd.key, sender=this);
      }
      else {
        send s, ClientPutRequest, (transactionId=Id, client=this, key=currentCmd.key, value=currentCmd.value, sender=this);
      }
    }
  }

  state Done {
    entry {
      announce ClientFinishedMonitor, this;
      send view, ClientFinished, this;
    }

    ignore RaftGetResponse, RaftPutResponse, HeartbeatTimeout;
  }
}
`,"../demos/raft/PSrc/RaftModules.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

module Server = {
  Server
}
;
module Timer = {
  Timer
}
;
module Client = {
  Client
}
;
module View = {
  View
}
;
`,"../demos/raft/PSrc/Server.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// A node in the Raft cluster. The implementation follows the Raft paper (Ongaro and
// Ousterhout, 2014). This implementation does not include log compaction / cluster
// reconfiguration.
type ServerId = int;
type TransactionId = int;

// Response message to the client
type RaftResponseData = (sender: Server, client: Client, transactionId: TransactionId, result: Result);
// event RaftResponse: RaftResponseData;
type RaftPutResponseData = (sender: Server, client: Client, transactionId: TransactionId, key: KeyT);
type RaftGetResponseData = (sender: Server, client: Client, success: bool, transactionId: TransactionId, value: ValueT);
// type RaftGetErrorData = (sender: Server, client: Client, transactionId: TransactionId, key: KeyT);
event RaftPutResponse: RaftPutResponseData;
event RaftGetResponse: RaftGetResponseData;
// event RaftGetError: RaftGetErrorData;


// Server initialization message
event ServerInit: (myId: ServerId, cluster: set[Server], viewServer: View);

// Vote request and response
type TermId = int;
type LogIndex = int;
type RequestVoteData = (term: TermId, candidate: Server, lastLogIndex: LogIndex, lastLogTerm: TermId);
event RequestVote: RequestVoteData;
type RequestVoteReplyData = (sender: Server, term: TermId, voteGranted: bool);
event RequestVoteReply: RequestVoteReplyData;

// Heartbeat message and response
type AppendEntriesData = (term: TermId, leader: Server, prevLogIndex: LogIndex,
prevLogTerm: TermId, entries: seq[ServerLog], leaderCommit: LogIndex);

event AppendEntries: AppendEntriesData;
type AppendEntriesReplyData = (sender: Server, term: TermId, success: bool, matchedIndex: LogIndex);
event AppendEntriesReply: AppendEntriesReplyData;

// Resetting a server (to model crashes)
event Reset;

// A candidate's reminder to itself to ask its next peer for a vote
event AskForVote;

// events to notify the server role change to the view server
event ViewChangedFollower: Server;
event ViewChangedLeader: Server;
event ViewChangedCandidate: Server;

// server logs
// Puts and gets both go through the log, so a get is answered only once it commits.
type ServerLog = (term: TermId, op: Op, key: KeyT, value: ValueT, client: Client, transactionId: TransactionId);

// A node in the Raft cluster
machine Server {
  // the application state
  var kvStore: KVStore;
  // the leader of the cluster
  var leader: Server;
  // size of the cluster
  var clusterSize: int;
  // nodes in the cluster
  var peers: set[Server];
  // the view service
  var viewServer: View;

  // Leader state (volatile)
  var nextIndex: map[Server, int];
  var matchIndex: map[Server, int];
  // Leader state (persistent)
  var currentTerm: int;
  var logs: seq[ServerLog];

  // States for voting
  var votedFor: Server;
  var votesReceived: set[Server];
  // peers a candidate has not yet asked for a vote this term
  var unasked: set[Server];

  // all servers
  var commitIndex: int;
  var lastApplied: int;

  // var heartbeatTimer: Timer;
  // var clientRequestQueue: seq[ClientRequestData];
  var requestSequenceNumber: int;
  var clientPutRequestQueue: seq[(sequenceNumber: int, payload: ClientPutRequestData)];
  var clientGetRequestQueue: seq[(sequenceNumber: int, payload: ClientGetRequestData)];
  var clientPutRequestCache: map[Client, map[int, RaftPutResponseData]];
  var clientGetRequestCache: map[Client, map[int, RaftGetResponseData]];
  // Part of the state machine: each client's last applied transaction and its result.
  // A retried request can reach the log twice (a new leader appends it again in its own
  // term); the second copy must not run again (Raft paper, section 8).
  var sessions: map[Client, (transactionId: TransactionId, result: Result)];

  start state Init {
    entry {
    }

    // every other variable starts at its default: term 0, empty log, no leader, no vote
    on ServerInit do (setup: (myId: ServerId, cluster: set[Server], viewServer: View)) {
      assert this in setup.cluster, "Server should be in the cluster";
      clusterSize = sizeof(setup.cluster);
      peers = setup.cluster;
      viewServer = setup.viewServer;
      commitIndex = -1;
      lastApplied = -1;
      goto Follower;
    }

    ignore Reset, ElectionTimeout, HeartbeatTimeout;
  }

  state Follower {
    entry {
      // reset the leader upon being a follower
      leader = default(Server);
      send viewServer, ViewChangedFollower, this;
    }

    on Shutdown do {
      goto FinishedServing;
    }

    on Reset do {
      reset();
    }

    on RequestVote do (payload: RequestVoteData) {
      handleRequestVote(payload);
    }

    on ClientPutRequest do (payload: ClientPutRequestData) {
      // check if the request has been processed
      respondOrForwardPut(payload);
    }

    on ClientGetRequest do (payload: ClientGetRequestData) {
      respondOrForwardGet(payload);
    }

    on AppendEntries do (payload: AppendEntriesData) {
      if (payload.term >= currentTerm) {
        leader = payload.leader;
        updateTermAndVote(payload.term);
      }

      handleAppendEntries(payload);
      if (leader != default(Server)) {
        // propagate client requests to the leader
        drainRequestQueuesTo(leader);
      }
    }

    on ElectionTimeout do {
      goto Candidate;
    }

    on HeartbeatTimeout do {
      notifyViewLog();
    }

    // a reminder left over from an earlier candidacy
    ignore RequestVoteReply, AppendEntriesReply, AskForVote;
  }

  state Candidate {
    entry {
      send viewServer, ViewChangedCandidate, this;
      currentTerm = currentTerm + 1;
      votedFor = default(Server);
      votesReceived = default(set[Server]);
      votesReceived += (this);
      // if there is only 1 server, no need to request vote
      if (sizeof(votesReceived) > clusterSize / 2) {
        goto Leader;
      }
      else {
        // Ask the peers one at a time, in an order the checker picks. Requests to
        // different peers travel separately, so one peer can answer, or hear of a newer
        // term, before another is asked.
        unasked = peers;
        unasked -= (this);
        send this, AskForVote;
      }
    }

    // the reminder after the last peer, or one left from an earlier term, finds no one
    on AskForVote do {
      var peer: Server;
      if (sizeof(unasked) > 0) {
        peer = choose(unasked);
        unasked -= (peer);
        send peer, RequestVote, (term=currentTerm, candidate=this, lastLogIndex=lastLogIndex(logs), lastLogTerm=lastLogTerm(logs));
        send this, AskForVote;
      }
    }

    on ClientPutRequest do (payload: ClientPutRequestData) {
      if (checkClientRequestCache(payload.client, payload.transactionId)) {
        return;
      }

      clientPutRequestQueue += (sizeof(clientPutRequestQueue), (sequenceNumber=requestSequenceNumber, payload=payload));
      requestSequenceNumber = requestSequenceNumber + 1;
    }

    on Shutdown do {
      goto FinishedServing;
    }

    on AppendEntries do (payload: AppendEntriesData) {
      if (payload.term >= currentTerm) {
        // if there is a leader, convert to follower
        updateTermAndVote(payload.term);
        handleAppendEntries(payload);
        goto Follower;
      }
      else {
        handleAppendEntries(payload);
      }
    }

    on AppendEntriesReply do (payload: AppendEntriesReplyData) {
      if (payload.term > currentTerm) {
        updateTermAndVote(payload.term);
        goto Follower;
      }
    }

    on RequestVoteReply do (payload: RequestVoteReplyData) {
      if (payload.term > currentTerm) {
        // if there is a vote with higher term, convert to follower
        updateTermAndVote(payload.term);
        goto Follower;
      }
      else if (payload.voteGranted && payload.term == currentTerm) {
        // if the vote is granted for me in this term, count it.
        votesReceived += (payload.sender);
        if (sizeof(votesReceived) > clusterSize / 2) {
          // if majority votes are received, become a leader
          goto Leader;
        }
      }

      // otherwise a rejection or a reply from an earlier term: nothing to count
    }

    on RequestVote do (payload: RequestVoteData)  {
      if (payload.term > currentTerm) {
        updateTermAndVote(payload.term);
        handleRequestVote(payload);
        goto Follower;
      }
      else {
        send payload.candidate, RequestVoteReply, (sender=this, term=currentTerm, voteGranted=false);
      }
    }

    on Reset do {
      reset();
    }

    on ElectionTimeout do {
      goto Candidate;
    }

    on HeartbeatTimeout do {
      notifyViewLog();
    }

    ignore ClientGetRequest;
  }

  state Leader {
    entry {
      send viewServer, ViewChangedLeader, this;
      leader = this;
      // instantiate the nextIndex and matchIndex
      nextIndex = fillMap(this, nextIndex, peers, sizeof(logs));
      matchIndex = fillMap(this, matchIndex, peers, -1);
      announce BecomeLeader, (term=currentTerm, leader=this, log=logs, commitIndex=commitIndex);
      // first exhaust the client request queu on its own
      drainRequestQueuesTo(this);
      broadcastAppendEntries();
    }

    on Shutdown do {
      goto FinishedServing;
    }

    on RequestVote do (payload: RequestVoteData) {
      if (currentTerm < payload.term) {
        handleRequestVote(payload);
        becomeFollower(payload.term);
      }
      else {
        send payload.candidate, RequestVoteReply, (sender=this, term=currentTerm, voteGranted=false);
      }
    }

    on RequestVoteReply do (payload: RequestVoteReplyData) {
      if (payload.term > currentTerm) {
        updateTermAndVote(payload.term);
        goto Follower;
      }
    }

    on HeartbeatTimeout do {
      broadcastAppendEntries();
      leaderCommits();
      notifyViewLog();
    }

    on AppendEntries do (payload: AppendEntriesData) {
      // a newer leader won without asking this server for its vote: step down
      // snappea-lint: allow mutation:swap-operator -- \`>=\` is equivalent: an equal term would mean two leaders in one term, which SafetyOneLeader rules out
      if (payload.term > currentTerm) {
        updateTermAndVote(payload.term);
        handleAppendEntries(payload);
        becomeFollower(payload.term);
      }

      // payload.term < currentTerm: two leaders never share a term (SafetyOneLeader)
      send payload.leader, AppendEntriesReply, (sender=this, term=currentTerm, success=false, matchedIndex=-1);
      leaderCommits();
    }

    on AppendEntriesReply do (payload: AppendEntriesReplyData) {
      if (payload.term < currentTerm) {
        return;
      }

      if (payload.term > currentTerm) {
        // if the leader receives a reply from another leader with a higher term
        // step down to a follower
        updateTermAndVote(payload.term);
        goto Follower;
      }

      if (payload.success) {
        // if the heartbeat is accepted,
        // update the nextIndex and matchIndex for the corresponding node.
        // Note that the leader can receive delayed message, so here we need to keep the
        // larger values of nextIndex and matchIndex.
        nextIndex[payload.sender] = Max(nextIndex[payload.sender], payload.matchedIndex + 1);
        matchIndex[payload.sender] = Max(matchIndex[payload.sender], payload.matchedIndex);
        leaderCommits();
      }
      else {
        if (payload.matchedIndex < 0) {
          // a rejection of me as a leader in an earlier term
          // this can happen when me and the other node simultaneously become a candidate
          // the other node received my heartbeat from the previous term and sent me a rejection
          // but currently, I am already at the newer term, so I can safely ignore this rejection
          return;
        }

        // rejected because of log mismatch
        // now, payload.matchedIndex is the index of the (potentially) first mismatched term
        // still, the leader can receive outdated message. To be conservative, it is safe to synchronize from
        // a smaller index.
        nextIndex[payload.sender] = Min(payload.matchedIndex, nextIndex[payload.sender]);
      }
    }

    // A get goes through the log like a put. Answering from the local store would let a
    // new leader that has not yet applied every committed put return an older value.
    on ClientGetRequest do (payload: ClientGetRequestData) {
      if (checkClientRequestCache(payload.client, payload.transactionId)) {
        return;
      }

      appendAndReplicate((term=currentTerm, op=GET, key=payload.key, value=-1, client=payload.client, transactionId=payload.transactionId));
    }

    on ClientPutRequest do (payload: ClientPutRequestData) {
      if (checkClientRequestCache(payload.client, payload.transactionId)) {
        return;
      }

      appendAndReplicate((term=currentTerm, op=PUT, key=payload.key, value=payload.value, client=payload.client, transactionId=payload.transactionId));
    }

    on Reset do {
      reset();
    }

    // a reminder left over from the candidacy that won
    ignore ElectionTimeout, AskForVote;
  }

  state FinishedServing {
    entry {
    }

    ignore Shutdown, RequestVote, RequestVoteReply, AppendEntries, AppendEntriesReply, ClientPutRequest, ClientGetRequest, HeartbeatTimeout, ElectionTimeout, AskForVote;
  }

  fun drainRequestQueuesTo(target: Server) {
    while (sizeof(clientPutRequestQueue) > 0 || sizeof(clientGetRequestQueue) > 0) {
      if (sizeof(clientPutRequestQueue) == 0) {
        send target, ClientGetRequest, forwardedGetRequest(clientGetRequestQueue[0].payload);
        clientGetRequestQueue -= (0);
      }
      else if (sizeof(clientGetRequestQueue) == 0) {
        send target, ClientPutRequest, forwardedPutRequest(clientPutRequestQueue[0].payload);
        clientPutRequestQueue -= (0);
      }
      else {
        // snappea-lint: allow mutation:swap-operator -- \`<=\` is equivalent: each queued request gets its own sequence number, so they are never equal
        if (clientPutRequestQueue[0].sequenceNumber < clientGetRequestQueue[0].sequenceNumber) {
          send target, ClientPutRequest, forwardedPutRequest(clientPutRequestQueue[0].payload);
          clientPutRequestQueue -= (0);
        }
        else {
          send target, ClientGetRequest, forwardedGetRequest(clientGetRequestQueue[0].payload);
          clientGetRequestQueue -= (0);
        }
      }
    }
  }

  fun respondOrForwardPut(payload: ClientPutRequestData) {
    if (checkClientRequestCache(payload.client, payload.transactionId)) {
      return;
    }

    if (leader != default(Server)) {
      send leader, ClientPutRequest, forwardedPutRequest(payload);
    }
    else {
      clientPutRequestQueue += (sizeof(clientPutRequestQueue), (sequenceNumber=requestSequenceNumber, payload=payload));
      requestSequenceNumber = requestSequenceNumber + 1;
    }
  }

  fun respondOrForwardGet(payload: ClientGetRequestData) {
    if (checkClientRequestCache(payload.client, payload.transactionId)) {
      return;
    }

    if (leader != default(Server)) {
      send leader, ClientGetRequest, forwardedGetRequest(payload);
    }
    else {
      clientGetRequestQueue += (sizeof(clientGetRequestQueue), (sequenceNumber=requestSequenceNumber, payload=payload));
      requestSequenceNumber = requestSequenceNumber + 1;
    }
  }

  fun forwardedPutRequest(request: ClientPutRequestData): ClientPutRequestData {
    return (transactionId=request.transactionId, client=request.client, key=request.key, value=request.value, sender=this);
  }

  fun forwardedGetRequest(request: ClientGetRequestData): ClientGetRequestData {
    return (transactionId=request.transactionId, client=request.client, key=request.key, sender=this);
  }

  fun handleRequestVote(reply: RequestVoteData) {
    // A handler for RequestVote messages
    leader = default(Server);
    if (reply.term < currentTerm) {
      // reject a vote with a smaller term
      send reply.candidate, RequestVoteReply, (sender=this, term=currentTerm, voteGranted=false);
    }
    else {
      updateTermAndVote(reply.term);
      // if votedFor is null or the candidate it has voted for
      // and the log is up-to-date, grant the vote. Reject otherwise.
      if ((votedFor == default(Server) || votedFor == reply.candidate)
      && logUpToDateCheck(reply.lastLogIndex, reply.lastLogTerm)) {
        votedFor = reply.candidate;
        send reply.candidate, RequestVoteReply, (sender=this, term=currentTerm, voteGranted=true);
      }
      else {
        send reply.candidate, RequestVoteReply, (sender=this, term=currentTerm, voteGranted=false);
      }
    }
  }

  fun handleAppendEntries(response: AppendEntriesData) {
    // handler of leader heartbeat, log synchronization
    var myLastIndex: int;
    var myLastTerm: int;
    var ptr: int;
    var mismatchedTerm: int;
    var i: int;
    var j: int;
    if (response.term < currentTerm) {
      // if the heartbeat is from a leader with an outdated term, reject the heartbeat
      send response.leader, AppendEntriesReply, (sender=this, term=currentTerm,
      success=false, matchedIndex=-1);
    }
    else if (sizeof(logs) <= response.prevLogIndex) {
      // If the log is very outdated, re-sync from the end of my log
      leader = response.leader;
      send response.leader, AppendEntriesReply, (sender=this, term=currentTerm, success=false, matchedIndex=sizeof(logs));
    }
    else if (response.prevLogIndex >= 0 && logs[response.prevLogIndex].term != response.prevLogTerm) {
      // Log consistency check failed here;
      // search for the first occurence of the mismatched
      // term and notify the leader.
      leader = response.leader;
      ptr = response.prevLogIndex;
      mismatchedTerm = logs[ptr].term;
      // find the first occurrence of the mismatched term
      // this includes the optimization described in the paper
      while (ptr > 0 && logs[ptr].term == mismatchedTerm) {
        ptr = ptr - 1;
      }

      send response.leader, AppendEntriesReply, (sender=this, term=currentTerm,
      success=false, matchedIndex=ptr);
    }
    else {
      // Check if any entries disagree; delete all entries after it.
      leader = response.leader;
      i = response.prevLogIndex + 1;
      // find the first mismatched entry
      while (i < sizeof(logs) && j < sizeof(response.entries)) {
        if (logs[i].term != response.entries[j].term) {
          break;
        }

        i = i + 1;
        j = j + 1;
      }

      // delete all entries after the mismatched entry
      while (i < sizeof(logs)) {
        logs -= (lastLogIndex(logs));
      }

      // Append entries from the leader
      j = 0;
      while (j < sizeof(response.entries)) {
        if (!(response.entries[j] in logs)) {
          logs += (response.prevLogIndex + 1 + j, response.entries[j]);
        }
        else {
          assert response.entries[j] == logs[response.prevLogIndex + 1 + j], "Inconsistent log entry";
        }

        j = j + 1;
      }

      if (response.leaderCommit > commitIndex) {
        commitIndex = Min(response.leaderCommit, lastLogIndex(logs));
      }

      executeCommands();
      send response.leader, AppendEntriesReply, (sender=this, term=currentTerm, success=true, matchedIndex=lastLogIndex(logs));
    }
  }

  fun broadcastAppendEntries() {
    // broadcasting of leader heartbeats
    var target: Server;
    var i: int;
    var j: int;
    var prevIndex: int;
    var prevTerm: int;
    var entries: seq[ServerLog];
    assert this == leader, "Only leader can broadcast AppendEntries";
    // print format("Broadcasting AppendEntries with log {0}", logs);
    foreach (target in peers) {
      if (this != target) {
        entries = default(seq[ServerLog]);
        prevIndex = nextIndex[target] - 1;
        prevTerm = getLogTerm(logs, prevIndex);

        if (nextIndex[target] < sizeof(logs)) {
          // if the current lead has something to send (nextIndex within range of logs)
          i = 0;
          j = nextIndex[target];
          // aggregate the logs to be synchronized
          while (j < sizeof(logs)) {
            entries += (i, logs[j]);
            i = i + 1;
            j = j + 1;
          }

          send target, AppendEntries, (term=currentTerm,
          leader=this,
          prevLogIndex=prevIndex,
          prevLogTerm=prevTerm,
          entries=entries,
          leaderCommit=commitIndex);
        }
        else {
          // send empty heartbeat
          send target, AppendEntries, (term=currentTerm,
          leader=this,
          prevLogIndex=prevIndex,
          prevLogTerm=prevTerm,
          entries=entries,
          leaderCommit=commitIndex);
        }
      }
    }
  }

  fun appendAndReplicate(newEntry: ServerLog) {
    var target: Server;
    var entries: seq[ServerLog];
    var i: int;
    if (!(newEntry in logs)) {
      logs += (sizeof(logs), newEntry);
    }

    // use info of nextIndex and matchIndex to broadcast to peers
    foreach (target in peers) {
      if (target != this && nextIndex[target] < sizeof(logs)) {
        entries = default(seq[ServerLog]);
        i = nextIndex[target];
        while (i < sizeof(logs)) {
          entries += (i - nextIndex[target], logs[i]);
          i = i + 1;
        }

        send target, AppendEntries, (term=currentTerm,
        leader=this,
        prevLogIndex=nextIndex[target] - 1,
        prevLogTerm=getLogTerm(logs, nextIndex[target] - 1),
        entries=entries,
        leaderCommit=commitIndex);
      }
    }

    leaderCommits();
  }

  fun leaderCommits() {
    // leader committing log entries
    // the next commit index
    var nextCommit: int;
    // the number of match indices that are greater than or equal to nextCommit
    var validMatchIndices: int;
    var i: int;
    var target: Server;
    assert this == leader, "Only leader can execute the log on its own";
    // iteratively search for that index
    nextCommit = lastLogIndex(logs);
    // Find the largest nextCommit such that the majority of matchIndex is greater than or equal to nextCommit
    while (nextCommit > commitIndex) {
      // counting itself first
      validMatchIndices = 1;
      foreach (target in peers) {
        if (target == this) {
          continue;
        }

        if (matchIndex[target] >= nextCommit) {
          validMatchIndices = validMatchIndices + 1;
        }
      }

      // if the majority of matchIndex is greater than or equal to nextCommit
      // also the term is currentTerm in this entry
      if (validMatchIndices > clusterSize / 2 && logs[nextCommit].term == currentTerm) {
        commitIndex = nextCommit;
        break;
      }

      nextCommit = nextCommit - 1;
    }

    // commitIndex = nextCommit;
    // apply the logs from lastApplied + 1 to commitIndex and answer their clients
    while (lastApplied < commitIndex) {
      lastApplied = lastApplied + 1;
      replyToClient(logs[lastApplied], applyEntry(lastApplied));
    }
  }

  // Apply one committed entry to the store and return its result.
  fun applyEntry(index: LogIndex): Result {
    var executionResult: ExecutionResult;
    var client: Client;
    announce EntryApplied, (logIndex=index, log=logs[index]);
    client = logs[index].client;
    if (client in sessions && logs[index].transactionId <= sessions[client].transactionId) {
      // a copy of a request that already ran
      return sessions[client].result;
    }

    if (logs[index].op == PUT) {
      executionResult = executePut(kvStore, logs[index].key, logs[index].value);
    }
    else {
      executionResult = executeGet(kvStore, logs[index].key);
    }

    kvStore = executionResult.newState;
    sessions[client] = (transactionId=logs[index].transactionId, result=executionResult.result);
    return executionResult.result;
  }

  // The leader answers the client of an applied entry and caches the answer for retries.
  fun replyToClient(applied: ServerLog, result: Result) {
    var putResponse: RaftPutResponseData;
    var getResponse: RaftGetResponseData;
    if (applied.op == PUT) {
      putResponse = (sender=this, client=applied.client, transactionId=applied.transactionId, key=applied.key);
      send applied.client, RaftPutResponse, putResponse;
      if (!(applied.client in keys(clientPutRequestCache))) {
        clientPutRequestCache[applied.client] = default(map[int, RaftPutResponseData]);
      }

      clientPutRequestCache[applied.client][applied.transactionId] = putResponse;
    }
    else {
      getResponse = (sender=this, client=applied.client, success=result.success, transactionId=applied.transactionId, value=result.value);
      send applied.client, RaftGetResponse, getResponse;
      if (!(applied.client in keys(clientGetRequestCache))) {
        clientGetRequestCache[applied.client] = default(map[int, RaftGetResponseData]);
      }

      clientGetRequestCache[applied.client][applied.transactionId] = getResponse;
    }
  }

  fun checkClientRequestCache(client: Client, transactionId: TransactionId): bool {
    // if the result is already in the cache, send it back
    if (client in clientGetRequestCache && transactionId in keys(clientGetRequestCache[client])) {
      send client, RaftGetResponse, clientGetRequestCache[client][transactionId];
      return true;
    }

    if (client in clientPutRequestCache && transactionId in keys(clientPutRequestCache[client])) {
      send client, RaftPutResponse, clientPutRequestCache[client][transactionId];
      return true;
    }

    return false;
  }

  fun executeCommands() {
    // a follower applies the entries from lastApplied + 1 to commitIndex; the leader answers
    while (lastApplied < commitIndex) {
      lastApplied = lastApplied + 1;
      applyEntry(lastApplied);
    }
  }

  fun logUpToDateCheck(lastIndex: LogIndex, lastTerm: TermId): bool {
    // Given \`lastIndex\` and \`lastTerm\` from the other node,
    // check if its logs is up-to-date.
    if (lastTerm > lastLogTerm(logs)) {
      // the lastTerm is greater than mine, then it is up-to-date
      return true;
    }

    if (lastTerm < lastLogTerm(logs)) {
      // the lastTerm is smaller than mine, then it is not up-to-date
      return false;
    }

    // the lastTerm is the same, then whichever's log is longer is up-to-date
    return lastIndex >= lastLogIndex(logs);
  }

  fun notifyViewLog() {
    send viewServer, NotifyLog, (server=this, log=logs);
  }

  fun becomeFollower(term: int) {
    // cancelTimer(electionTimer);
    updateTermAndVote(term);
    goto Follower;
  }

  fun updateTermAndVote(term: int) {
    if (term > currentTerm) {
      // if the term is changed, then reset the votedFor since
      // it has not voted in the new term.
      votedFor = default(Server);
    }

    // the only case is currentTerm == term
    currentTerm = term;
  }

  fun reset() {
    // crash a node, reset volatile states
    // and become a follower (just as it starts up); the log and term persist, and the
    // store is rebuilt by applying the log again
    commitIndex = -1;
    lastApplied = -1;
    kvStore = newStore();
    sessions = default(map[Client, (transactionId: TransactionId, result: Result)]);
    nextIndex = fillMap(this, nextIndex, peers, 0);
    matchIndex = fillMap(this, matchIndex, peers, -1);
    goto Follower;
  }
}
`,"../demos/raft/PSrc/Timer.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.
// $ is a model choice: the checker explores both outcomes across schedules.

// A Timer machine that timeouts non-deterministically.

event StartTimer;
event ElectionTimeout;
event HeartbeatTimeout;
event Tick;

// snappea: driver
machine Timer {
  var holder: machine;
  var timeoutEvent: event;

  start state Init {
    entry (setup: (user: machine, timeoutEvent: event)) {
      holder = setup.user;
      timeoutEvent = setup.timeoutEvent;
      goto TimerIdle;
    }

    ignore Tick, StartTimer;
  }

  state TimerIdle {
    on StartTimer do {
      goto TimerTick;
    }

    on Shutdown goto TimerShutdown;
    ignore Tick;
  }

  state TimerTick {
    entry {
      checkTick();
    }

    on Tick do {
      checkTick();
    }

    on Shutdown goto TimerShutdown;
    ignore StartTimer;
  }

  state TimerShutdown {
    ignore StartTimer, Tick;
  }

  fun checkTick() {
    if ($) {
      // non-deterministic timeout
      send holder, timeoutEvent;
      goto TimerIdle;
    }
    else {
      send this, Tick;
    }
  }
}
`,"../demos/raft/PSrc/Utils.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// Some utility functions
fun startTimer(timer: Timer) {
  send timer, StartTimer;
}

fun lastLogIndex(log: seq[ServerLog]): LogIndex {
  return sizeof(log) - 1;
}

fun getLogTerm(log: seq[ServerLog], index: int): int {
  // get the term of the log entry at index; 0 before the first entry
  // snappea-lint: allow mutation:swap-operator -- \`>\` is equivalent: callers pass nextIndex - 1, and nextIndex never passes the end of the leader's log, because a follower's success reply reports a log it has just cut to the leader's entries
  if (index < 0 || index >= sizeof(log)) {
    return 0;
  }
  else {
    return log[index].term;
  }
}

fun lastLogTerm(log: seq[ServerLog]): int {
  if (sizeof(log) == 0) {
    return 0;
  }
  else {
    return log[sizeof(log) - 1].term;
  }
}

fun Max(a: int, b: int): int {
  // snappea-lint: allow coverage -- callers pass a follower's newer matchedIndex as b, and one follower's replies arrive in order; the guard is for networks that reorder
  if (a > b) {
    return a;
  }
  else {
    return b;
  }
}

fun Min(a: int, b: int): int {
  if (a < b) {
    return a;
  }
  else {
    return b;
  }
}

fun fillMap(self: machine, m: map[Server, int], servers: set[Server], value: int): map[Server, int] {
  var server: Server;
  foreach(server in servers) {
    if (server != self) {
      m[server] = value;
    }
  }

  return m;
}
`,"../demos/raft/PSrc/View.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.
// $ is a model choice: the checker explores both outcomes across schedules.

// A View service that manages the view of the cluster. It is responsible for maintaining
// roles of, injecting failures to and shutting down the nodes.

// Shutdown message will be sent to the cluster when
// client notifies the view service that it has finished all requests AND got all responses
event Shutdown;
// A node can notify the view service about its log entires
// This is used for choosing servers that should receive an election timeout
event NotifyLog: (server: Server, log: seq[ServerLog]);

// snappea: driver
// Test environment: starts the cluster and clients, injects timeouts and crashes.
machine View {
  // the cluster nodes
  var servers: set[Server];
  // the probability that a node got an election timeout [0, 100]
  // this is used to model network failure (i.e. a follower does not receive heartbeat)
  var timeoutRate: int;
  // the probability that a node crashes [0, 100]
  var crashRate: int;
  // the total number failures that can be injected
  var numFailures: int;
  // election timeouts still to force, one per round, each to a server the checker chooses,
  // whether or not there is a leader: timers that fire while an election is under way
  var forcedElections: int;
  // the timer for the view service to perform an action
  var triggerTimer: Timer;
  // the set of clients that have finished all requests
  var clientsDone: set[machine];
  // the number of clients
  var numClients: int;

  // the set of followers, leaders and candidates
  var followers: set[Server];
  var leaders: set[Server];
  var candidates: set[Server];
  // the set of servers that have not sent a \`RequestVote\` message
  // this set will be exahusted when the view service
  // cannot detect any leader in the cluster
  var requestVotePendingSet: set[Server];
  // the logs of nodes
  var serverLogs: map[Server, seq[ServerLog]];
  // number of rounds of actions where the view service cannot detect any leader
  var noLeaderRounds: int;

  start state Init {
    entry (setup: (numServers: int, numClients: int, timeoutRate: int, crashRate: int, numFailures: int, forcedElections: int)) {
      var i: int;
      var server: Server;
      timeoutRate = setup.timeoutRate;
      numClients = setup.numClients;
      crashRate = setup.crashRate;
      numFailures = setup.numFailures;
      forcedElections = setup.forcedElections;
      followers = default(set[Server]);
      // at a moment, there can be multiple leaders, e.g. partitioned network
      leaders = default(set[Server]);
      candidates = default(set[Server]);
      requestVotePendingSet = default(set[Server]);
      serverLogs = default(map[Server, seq[ServerLog]]);
      noLeaderRounds = 0;

      while (i < setup.numServers) {
        server = new Server();
        servers += (server);
        serverLogs += (server, default(seq[ServerLog]));
        i = i + 1;
      }

      i = 0;
      foreach (server in servers) {
        send server, ServerInit, (myId=i, cluster=servers, viewServer=this);
        followers += (server);
        i = i + 1;
      }

      triggerTimer = new Timer((user=this, timeoutEvent=HeartbeatTimeout));
      clientsDone = default(set[machine]);
      // the plan comes first, so the liveness spec waits for every client
      announce ClientsPlanned, numClients;
      i = 0;
      while (i < numClients) {
        new Client((viewService=this, servers=servers, requests=randomWorkload(3)));
        i = i + 1;
      }

      goto Monitoring;
    }
  }

  state Monitoring {
    entry {
      var server: Server;
      startTimer(triggerTimer);
      server = choose(servers);
      candidates += (server);
      send server, ElectionTimeout;
    }

    on NotifyLog do (payload: (server: Server, log: seq[ServerLog])) {
      // one server's reports arrive in the order it sent them, so the last is the newest
      serverLogs[payload.server] = payload.log;
    }

    on ViewChangedLeader do (server: Server) {
      // server change its role to a leader
      noLeaderRounds = 0;
      leaders += (server);
      followers -= (server);
      candidates -= (server);
    }

    on ViewChangedFollower do (server: Server) {
      // server change its role to a follower
      followers += (server);
      candidates -= (server);
      leaders -= (server);
    }

    on ViewChangedCandidate do (server: Server) {
      // server change its role to a candidate
      candidates += (server);
      followers -= (server);
      leaders -= (server);
    }

    on HeartbeatTimeout do {
      var server: Server;
      if (forcedElections > 0) {
        server = choose(servers);
        send server, ElectionTimeout;
        forcedElections = forcedElections - 1;
      }

      // print format("Current view: leaders={0} followers={1} candidates={2}", leaders, followers, candidates);
      if (sizeof(leaders) == 0) {
        if (noLeaderRounds % 25 == 0 && sizeof(requestVotePendingSet) > 0) {
          // non-deterministically choose a server to trigger an election
          // either the current most up-to-date server or a random server
          if ($) {
            server = mostUpToDateServer(requestVotePendingSet);
          }
          else {
            server = choose(requestVotePendingSet);
          }

          requestVotePendingSet -= (server);
          // print format("NoLeader rounds exceeded, trigger election on {0}", server);
          send server, ElectionTimeout;
          candidates += (server);
          followers -= (server);
          noLeaderRounds = 0;
        }

        if (sizeof(requestVotePendingSet) == 0) {
          requestVotePendingSet = servers;
        }

        noLeaderRounds = noLeaderRounds + 1;
      }
      else {
        foreach (server in servers) {
          send server, HeartbeatTimeout;
        }

        foreach (server in followers) {
          if (choose(100) < timeoutRate && numFailures > 0) {
            // print format("Failure Injection: timeout a follower {0}", server);
            send server, ElectionTimeout;
            numFailures = numFailures - 1;
            startTimer(triggerTimer);
            return;
          }
        }

        foreach (server in leaders) {
          if (choose(100) < crashRate && numFailures > 0) {
            // print format("Failure Injection: crash a leader {0}", server);
            send server, Reset;
            numFailures = numFailures - 1;
            startTimer(triggerTimer);
            return;
          }
        }

        foreach (server in candidates) {
          if (choose(100) < crashRate && numFailures > 0) {
            // print format("Failure Injection: crash a candidate {0}", server);
            send server, Reset;
            numFailures = numFailures - 1;
            startTimer(triggerTimer);
            return;
          }
        }
      }

      startTimer(triggerTimer);
    }

    on ClientFinished do (client: machine) {
      var i: int;
      clientsDone += (client);
      if (sizeof(clientsDone) == numClients) {
        while (i < sizeof(servers)) {
          send servers[i], Shutdown;
          i = i + 1;
        }

        goto ViewServiceEnd;
      }
    }
  }

  state ViewServiceEnd {
    entry {
      send triggerTimer, Shutdown;
    }

    ignore ClientFinished, HeartbeatTimeout, ViewChangedCandidate, NotifyLog, ViewChangedLeader, ViewChangedFollower;
  }

  fun mostUpToDateServer(choices: set[Server]): Server {
    // get the server with the most up-to-date logs (in the view of the view service)
    // it might not be the real most up-to-date server in the cluster because of the message delay
    var server: Server;
    var candidate: Server;
    var term: int;
    var length: int;
    // print format("Choose candidate: server |-> logs: {0}", serverLogs);
    foreach (server in servers) {
      if (candidate == default(Server)) {
        candidate = server;
        term = lastLogTerm(serverLogs[server]);
        length = sizeof(serverLogs[server]);
      }
      else {
        if (sizeof(serverLogs[server]) > 0) {
          if (term < lastLogTerm(serverLogs[server])) {
            term = lastLogTerm(serverLogs[server]);
            length = sizeof(serverLogs[server]);
            candidate = server;
          }
          else if (term == lastLogTerm(serverLogs[server])) {
            if (length < sizeof(serverLogs[server])) {
              length = sizeof(serverLogs[server]);
              candidate = server;
            }
          }
        }
      }
    }

    return candidate;
  }
}
`,"../demos/raft/PTst/RaftTests.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.
// $ is a model choice: the checker explores both outcomes across schedules.

event RaftConfig: (quorumSize: int);

fun setUpCluster(numServers: int, numClients: int, timeoutRate: int, crashRate: int, numFailures: int): View {
  return setUpRacingCluster(numServers, numClients, timeoutRate, crashRate, numFailures, 0);
}

// Like setUpCluster, and also forces forcedElections election timeouts, one per View round.
fun setUpRacingCluster(numServers: int, numClients: int, timeoutRate: int, crashRate: int, numFailures: int, forcedElections: int): View {
  announce RaftConfig, (quorumSize=numServers / 2 + 1,);
  return new View((numServers=numServers, numClients=numClients,
  timeoutRate=timeoutRate, crashRate=crashRate, numFailures=numFailures, forcedElections=forcedElections));
}

fun randomWorkload(numCmd: int): seq[Command] {
  var cmds: seq[Command];
  var puts: set[int];
  var i: int;
  var key: int;
  assert numCmd <= 100, "Too many commands!";
  cmds = default(seq[Command]);
  puts = default(set[int]);
  i = 0;
  while (i < numCmd) {
    // choose an existing key or a new key
    // non-deterministically
    if (sizeof(puts) > 0 && $) {
      key = choose(puts);
    }
    else {
      key = choose(10);
      puts += (key);
    }

    if (sizeof(puts) == 0 || $) {
      // PUT
      cmds += (i, (op=PUT, key=key, value=choose(1024)));
    }
    else {
      // GET
      cmds += (i, (op=GET, key=key, value=-1));
    }

    i = i + 1;
  }

  return cmds;
}

machine OneClientOneServerReliable {
  start state Init {
    entry {
      var view: View;
      view = setUpCluster(1, 1, 0, 0, 0);
    }
  }
}

machine OneClientFiveServersReliable {
  start state Init {
    entry {
      var view: View;
      view = setUpCluster(5, 1, 0, 0, 0);
    }
  }
}

machine OneClientFiveServersUnreliable {
  start state Init {
    entry {
      var view: View;
      view = setUpCluster(5, 1, 5, 5, 100);
    }
  }
}

machine OneClientThreeServersReliable {
  start state Init {
    entry {
      var view: View;
      view = setUpCluster(3, 1, 0, 0, 0);
    }
  }
}

machine OneClientThreeServersUnreliable {
  start state Init {
    entry {
      var view: View;
      view = setUpCluster(3, 1, 5, 5, 100);
    }
  }
}

machine TwoClientsThreeServersReliable {
  start state Init {
    entry {
      var view: View;
      view = setUpCluster(3, 2, 0, 0, 0);
    }
  }
}

machine TwoClientsThreeServersUnreliable {
  start state Init {
    entry {
      var view: View;
      view = setUpCluster(3, 2, 5, 5, 100);
    }
  }
}

machine ThreeClientsOneServerReliable {
  start state Init {
    entry {
      var view: View;
      view = setUpCluster(1, 3, 0, 0, 0);
    }
  }
}

// Three servers time out together: votes cross between candidates of different terms, and
// replies arrive after their sender has moved to a newer term.
machine ElectionRaces {
  start state Init {
    entry {
      var view: View;
      view = setUpRacingCluster(3, 1, 30, 30, 10, 6);
    }
  }
}
`,"../demos/raft/PTst/Testscript.p":`// Raft: servers elect a leader and replicate its log despite delayed or dropped messages.
// Safety rules compare leaders, log entries, and applied commands.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

module ServingTests = {
  OneClientOneServerReliable,
  OneClientThreeServersReliable,
  OneClientThreeServersUnreliable,
  OneClientFiveServersReliable,
  OneClientFiveServersUnreliable,
  TwoClientsThreeServersReliable,
  TwoClientsThreeServersUnreliable,
  ThreeClientsOneServerReliable,
  ElectionRaces
}
;

test oneClientOneServerReliable [main=OneClientOneServerReliable]:
assert SafetyOneLeader, SafetyLeaderCompleteness, SafetyStateMachine, SafetyLogMatching, LivenessClientsDone, LivenessProgress, SafetySynchronization in
(union Server, Timer, Client, View, ServingTests);

test oneClientThreeServersReliable [main=OneClientThreeServersReliable]:
assert SafetyOneLeader, SafetyLeaderCompleteness, SafetyStateMachine, SafetyLogMatching, LivenessClientsDone, LivenessProgress, SafetySynchronization in
(union Server, Timer, Client, View, ServingTests);

test oneClientThreeServersUnreliable [main=OneClientThreeServersUnreliable]:
assert SafetyOneLeader, SafetyLeaderCompleteness, SafetyStateMachine, SafetyLogMatching, LivenessClientsDone, LivenessProgress, SafetySynchronization in
(union Server, Timer, Client, View, ServingTests);

test oneClientFiveServersReliable [main=OneClientFiveServersReliable]:
assert SafetyOneLeader, SafetyLeaderCompleteness, SafetyStateMachine, SafetyLogMatching, LivenessClientsDone, LivenessProgress, SafetySynchronization in
(union Server, Timer, Client, View, ServingTests);

test oneClientFiveServersUnreliable [main=OneClientFiveServersUnreliable]:
assert SafetyOneLeader, SafetyLeaderCompleteness, SafetyStateMachine, SafetyLogMatching, LivenessClientsDone, LivenessProgress, SafetySynchronization in
(union Server, Timer, Client, View, ServingTests);

test threeClientsOneServerReliable [main=ThreeClientsOneServerReliable]:
assert SafetyOneLeader, SafetyLeaderCompleteness, SafetyStateMachine, SafetyLogMatching, LivenessClientsDone, LivenessProgress, SafetySynchronization in
(union Server, Timer, Client, View, ServingTests);

test twoClientsThreeServersReliable [main=TwoClientsThreeServersReliable]:
assert SafetyOneLeader, SafetyLeaderCompleteness, SafetyStateMachine, SafetyLogMatching, LivenessClientsDone, LivenessProgress, SafetySynchronization in
(union Server, Timer, Client, View, ServingTests);

test twoClientsThreeServersUnreliable [main=TwoClientsThreeServersUnreliable]:
assert SafetyOneLeader, SafetyLeaderCompleteness, SafetyStateMachine, SafetyLogMatching, LivenessClientsDone, LivenessProgress, SafetySynchronization in
(union Server, Timer, Client, View, ServingTests);

test electionRaces [main=ElectionRaces]:
assert SafetyOneLeader, SafetyLeaderCompleteness, SafetyStateMachine, SafetyLogMatching, LivenessClientsDone, LivenessProgress, SafetySynchronization in
(union Server, Timer, Client, View, ServingTests);
`,"../demos/retry/PSpec/Budget.p":`// Retry budget: a client makes at most three attempts. The server may drop requests;
// timers trigger retries. The rule requires success or failure within one second.
// This observer checks a rule; it does not implement the system. Hot states require
// eventual progress.

// The budget is an ordinary spec. In a spec handler, clocks are those of the
// machine that announced/sent the observed event, so Elapsed(o.started) is
// measured on the client's clock.
spec ResolvesWithinDeadline observes Outcome {
  start state Watching {
    // snappea-lint: allow unused-payload-field -- deadline applies to both success and failure; ok is diagnostic only
    on Outcome do (o: (ok: bool, started: int)) {
      assert Elapsed(o.started) <= ms(1000),
      format("resolved (ok = {0}) after up to {1}us; deadline is 1000000us",
      o.ok, Elapsed(o.started));
    }
  }
}
`,"../demos/retry/PSrc/RetryClient.p":`// Retry budget: a client makes at most three attempts. The server may drop requests;
// timers trigger retries. The rule requires success or failure within one second.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.
// $ is a model choice: the checker explores both outcomes across schedules.

// A client calls a flaky server with 3 attempts, a 300ms per-attempt timeout and 50ms /
// 100ms backoff, and must resolve (success or error) within its caller's 1s deadline. No
// numbers in this file are delivery latencies; those live in PTst/latency.toml.

type RequestData  = (client: Client, attempt: int);

event Request  : RequestData;
event Response : int;          // attempt
event Timeout : int;       // attempt
event BackoffDone : int;
event Outcome : (ok: bool, started: int);   // announced to specs

machine Server {
  start state Serving {
    on Request do (request: RequestData) {
      if ($) {
        return;
      }
      // dropped
      Elapse(ms(8), ms(36));
      send request.client, Response, request.attempt;
    }
  }
}

machine Client {
  var server: Server;
  var attempt: int;
  var started: int;
  var timeoutAfter: int;
  var backoff: seq[int];

  start state Init {
    entry (configuredServer: Server) {
      server = configuredServer;
      timeoutAfter = ms(300);
      backoff += (0, ms(50));
      backoff += (1, ms(100));
      started = Mark();
      goto Trying;
    }
  }

  state Trying {
    entry {
      attempt = attempt + 1;
      send server, Request, (client = this, attempt = attempt);
      StartTimer(this, Timeout, attempt, timeoutAfter);
    }

    on Response do (replyAttempt: int) {
      if (replyAttempt == attempt) {
        announce Outcome, (ok = true, started = started);
        goto Done;
      }
    }

    on Timeout do (replyAttempt: int) {
      if (replyAttempt != attempt) {
        return;
      }

      if (attempt == 3) {
        announce Outcome, (ok = false, started = started);
        goto Done;
      }

      StartTimer(this, BackoffDone, attempt, backoff[attempt - 1]);
      goto BackingOff;
    }
  }

  state BackingOff {
    on BackoffDone goto Trying;
    ignore Response, Timeout;
  }

  state Done {
    ignore Response, Timeout, BackoffDone;
  }
}
`,"../demos/retry/PSrc/Time.p":`// Retry budget: a client makes at most three attempts. The server may drop requests;
// timers trigger retries. The rule requires success or failure within one second.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.

// The entire time "extension": plain P foreign functions. Times are int microseconds. The
// checker implements them natively (causal clocks, see ../../PROPOSAL.md).

// The machine's local clock: worst / best case. Use for absolute deadlines.
fun Now(): int;
fun NowBest(): int;

// A stopwatch. Mark() captures the current clock; Elapsed(m) is the worst
// (ElapsedBest the best) case of now - mark, computed with the correlation
// kept, so shared history cancels. Use these for budgets, not Now() - t0.
fun Mark(): int;
fun Elapsed(m: int): int;
fun ElapsedBest(m: int): int;

// Local work taking between lo and hi microseconds.
fun Elapse(lo: int, hi: int);

fun ms(n: int): int {
  return n * 1000;
}
`,"../demos/retry/PSrc/Timer.p":`// Retry budget: a client makes at most three attempts. The server may drop requests;
// timers trigger retries. The rule requires success or failure within one second.
// Each machine owns its variables. Sending queues an event; the receiver handles it when
// the scheduler runs that actor.
// $ is a model choice: the checker explores both outcomes across schedules.

// A one-shot timer, one machine per armed timer. It needs no time semantics of its own:
// the new machine starts at its creator's clock, Elapse advances that clock by \`after\`, so
// the timeout it sends is stamped creation + after. untimed: the timeout may be delivered
// before replies stamped earlier, as with today's $-timers. --timed: events certainly
// arriving earlier are handled first. Cancelling is done by the holder ignoring stale
// tags, which is simpler and race-free compared to a cancel message.

type TimerConfig = (holder: machine, ev: event, tag: int, after: int);

machine Timer {
  start state Arming {
    entry (t: TimerConfig) {
      Elapse(t.after, t.after);
      send t.holder, t.ev, t.tag;
    }
  }
}

fun StartTimer(holder: machine, ev: event, tag: int, after: int) {
  new Timer((holder = holder, ev = ev, tag = tag, after = after));
}
`,"../demos/retry/PTst/Test.p":`// Retry budget: a client makes at most three attempts. The server may drop requests;
// timers trigger retries. The rule requires success or failure within one second.
// This test harness chooses the number of actors and starts the workload. The checker
// varies their scheduling and model choices.

machine Main {
  start state Init {
    entry {
      new Client(new Server());
    }
  }
}

test tcRetry [main=Main]: assert ResolvesWithinDeadline in {
  Main, Client, Server, Timer
}
;
`,"../demos/retry/PTst/latency.toml":`# Delivery latencies (\`snappea check --latency PTst/latency.toml\`).
# Ranges are "lo..hi" in us/ms/s.

[profile.same-az]
default = "0..0"            # anything unlisted, e.g. Timer -> holder
Request    = "1ms..2ms"
Response   = "1ms..2ms"

[profile.cross-region]
extends = "same-az"
Request    = "60ms..90ms"
Response   = "60ms..90ms"

# Which profile each test case uses unless \`--latency <file>:<profile>\` names one.
[tests]
tcRetry = "same-az"
`}),p=[{id:`lost-update`,title:`Hello P: a lost update`,blurb:`Two clients increment a shared counter with a read and then a write. Check it to find the interleaving that loses an update, then step through the trace.`,roots:[{from:`../demos/hello/`}],open:`LostUpdate.p`,testCase:`tcTwoClients`},{id:`client-server`,title:`Bank client/server`,blurb:`Clients withdraw money from a bank server backed by a database. A safety spec checks balances never drop below 10; a liveness spec checks every request gets a reply. tcAbstractServer uses a deliberately buggy abstract bank.`,roots:[{from:`../demos/bank/`}],open:`PSrc/Server.p`,testCase:`tcAbstractServer`},{id:`two-phase-commit`,title:`Two-phase commit`,blurb:`A coordinator runs two-phase commit over participants, with timers and an optional failure injector. The Atomicity spec checks every participant agrees on each transaction.`,roots:[{from:`../demos/commit/`},{from:`../demos/common/Timer/`,to:`Common/Timer/`},{from:`../demos/common/FailureInjector/`,to:`Common/FailureInjector/`}],open:`PSrc/Coordinator.p`,testCase:`tcMultipleClientsWithFailure`},{id:`espresso`,title:`Espresso machine`,blurb:`A coffee maker and its control panel, driven by sane and 'crazy' users pressing buttons in any order. The spec checks the machine never brews in an invalid state.`,roots:[{from:`../demos/espresso/`}],open:`PSrc/CoffeeMakerControlPanel.p`,testCase:`tcCrazyUserUsingCoffeeMachine`},{id:`failure-detector`,title:`Failure detector`,blurb:`A heartbeat-based failure detector with nodes that can crash. The spec checks that only crashed nodes are ever reported as failed.`,roots:[{from:`../demos/detector/`},{from:`../demos/common/Timer/`,to:`Common/Timer/`},{from:`../demos/common/FailureInjector/`,to:`Common/FailureInjector/`}],open:`PSrc/FailureDetector.p`,testCase:`tcTest_FailureDetector`},{id:`paxos`,title:`Single-decree Paxos`,blurb:`Proposers, acceptors and learners. The spec checks at most one value is ever chosen.`,roots:[{from:`../demos/paxos/`}],open:`PSrc/proposer.p`,testCase:`testBasicPaxos3on3`},{id:`raft`,title:`Raft`,blurb:`Leader election and log replication with unreliable networks, checked against safety (one leader per term, log matching, …) and liveness specs. Larger: allow more time to explore.`,roots:[{from:`../demos/raft/`}],open:`PSrc/Server.p`,testCase:`oneClientThreeServersUnreliable`},{id:`retry-budget`,title:`Time: retry budget`,blurb:`Uses the snappea time extension: a client retries with timeouts and backoff, and a spec asserts every request resolves within a 1 s budget. Set timeoutAfter = ms(250) in PSrc/RetryClient.p to fix it.`,roots:[{from:`../demos/retry/`}],open:`PSrc/RetryClient.p`,testCase:`tcRetry`,extraArgs:`--latency PTst/latency.toml --timed`}],m={id:`custom`,title:`Your files`,blurb:`Files you opened or that came from a shared link. Edits are kept in the page URL, so copy it to share this project. Drop .p files, a folder or a .zip anywhere to open others.`,roots:[],open:``,testCase:``},h=[`PSrc/`,`PSpec/`,`PTst/`,`Common/`];function g(e){let t=e=>{let t=h.findIndex(t=>e.startsWith(t));return t<0?e.includes(`/`)?h.length:-1:t};return[...e].sort((e,n)=>t(e)-t(n)||e.localeCompare(n))}function _(e){let t={};for(let n of e.roots)for(let[e,r]of Object.entries(f))e.startsWith(n.from)&&(t[(n.to??``)+e.slice(n.from.length)]=r);return t}var v=/\.(p|toml|json|txt|md)$/i,y=/(^|\/)(\.[^/]*|__MACOSX|PCheckerOutput|PGenerated|node_modules|target)(\/|$)/,b=500,x=2e6;function S(e){return v.test(e)&&!y.test(e)}async function C(e,t,n){let r=i(e,{filter:e=>S(e.name)&&e.originalSize<=x});for(let[e,i]of Object.entries(r))n.push({path:t+e,read:async()=>i})}async function w(e,t,n){/\.zip$/i.test(e.name)?await C(new Uint8Array(await e.arrayBuffer()),t.replace(/[^/]*$/,``),n):S(t)&&e.size<=x&&n.push({path:t,read:async()=>new Uint8Array(await e.arrayBuffer())})}function ee(e){let t=e.createReader(),n=[];return new Promise((e,r)=>{let i=()=>t.readEntries(t=>{if(!t.length)return e(n);n.push(...t),i()},r);i()})}async function T(e,t){let n=e.fullPath.replace(/^\//,``);if(e.isDirectory){if(y.test(n))return;for(let n of await ee(e))await T(n,t)}else await w(await new Promise((t,n)=>e.file(t,n)),n,t)}function E(e){let t=0;for(;;){let n=e[0].slice(t).split(`/`);if(n.length<2)break;let r=n[0]+`/`;if(!e.every(e=>e.slice(t).startsWith(r)))break;t+=r.length}return e=>e.slice(t)}async function D(e){if(e.length>b)throw Error(`Too many files (${e.length}); the limit is ${b}.`);if(!e.some(e=>/\.p$/i.test(e.path)))throw Error(`No .p files found.`);let t=E(e.map(e=>e.path)),n={};for(let i of e)n[t(i.path)]=r(await i.read());return n}async function O(e){let t=[],n=[...e.items].map(e=>e.webkitGetAsEntry?.()).filter(e=>!!e),r=[...e.files];if(n.length)for(let e of n)await T(e,t);else for(let e of r)await w(e,e.name,t);return D(t)}async function te(e){let t=[];for(let n of[...e])await w(n,n.webkitRelativePath||n.name,t);return D(t)}var ne=[],re=[];(()=>{let e=`lc,34,7n,7,7b,19,,,,2,,2,,,20,b,1c,l,g,,2t,7,2,6,2,2,,4,z,,u,r,2j,b,1m,9,9,,o,4,,9,,3,,5,17,3,1n,9,16,o,,x,1i,3,,i,,7,a,2,t,3,1k,,,7,2,2,2,3,9,,a,2,q,,2,3,1k,,,5,4,2,2,3,3,,u,2,3,,b,3,1k,,,8,,3,,3,k,2,m,6,,3,1k,,,7,2,2,2,3,7,3,a,2,u,,1n,5,3,3,,4,9,,14,5,1j,,,7,,3,,4,7,2,b,2,t,3,1k,,,7,,3,,4,7,2,b,2,f,,c,4,1j,2,,7,,3,,4,9,,a,2,t,3,1y,,4,6,,,,8,i,2,1p,,,8,c,8,2q,,,a,b,7,21,2,r,,,,,,4,2,1d,k,,2,5,b,,10,9,,2u,b,,6,n,4,4,3,g,4,d,,,3,6,,f,,jj,3,qa,4,s,3,t,2,u,2,1s,w,9,,19,3,,,39,2,y,,3a,c,4,c,63,5,1l,a,,,,,2,o,2,,1c,1a,2,c,k,5,1b,h,12,9,c,3,u,d,1k,e,1c,k,48,3,,l,4,,6,,2,3,5i,1s,ek,,5f,x,2da,3,3x,,2o,w,fe,6,2x,2,n9w,4,,a,w,2,28,2,7k,,3,,4,,n,5,4,,2b,2,1e,i,q,i,d,,12,8,p,d,18,4,1b,e,10,,1v,e,c,,8,2,1a,,1f,,,3,2,2,5,2,,,15,5,5,2,6k,8,,2,fn4,,kh,g,g,g,a6,2,gt,,6a,,45,5,1ae,3,,2,5,4,14,3,4,,4l,2,fx,4,1t,5,8t,2,25,6,1y,b,1d,4,3e,3,1h,f,15,,2,2,a,4,19,b,7,,1p,3,10,e,g,2,18,,c,3,1c,e,8,4,,2,2k,c,6,,2,,4d,c,l,4,1j,2,,7,2,2,2,3,9,,a,2,2,7,3,5,1v,9,,,2,,,4,,5,,,e,2,2a,i,n,,29,k,6j,7,2,9,r,2,2a,h,2y,d,2t,3,2,a,74,f,6t,6,,2,2,4,,,,2,3x,7,2,7,3,,s,a,14,7,,4,8,,9,b,1a,g,5i,8,5j,8,,8,2a,m,,e,3e,6,3,,,2,,7,,,1u,5,,2,,5,9n,4,9,2,,,1c,7,3,5,n,,44l,,6,f,8ug,i,1xc,5,1n,7,t4,,,1j,7,4,29,,b,2,f57,2,3mp,1a,2,n,f2,5,3,6,8,8,2,7,u,4,44,3,1iz,1j,4,1e,8,,e,,m,5,,f,11s,7,,h,2,7,,2,,5,2s,,4g,7,af,,1p,4,e4,4,72,2,6r,,2,,7,2,5,,d6,7,31,7,240,5`.split(`,`).map(e=>e?parseInt(e,36):1);for(let t=0,n=0;t<e.length;t++)(t%2?re:ne).push(n+=e[t])})();function ie(e){if(e<768)return!1;for(let t=0,n=ne.length;;){let r=t+n>>1;if(e<ne[r])n=r;else if(e>=re[r])t=r+1;else return!0;if(t==n)return!1}}function ae(e){return e>=127462&&e<=127487}var oe=8205;function se(e,t,n=!0,r=!0){return(n?ce:le)(e,t,r)}function ce(e,t,n){if(t==e.length)return t;t&&de(e.charCodeAt(t))&&fe(e.charCodeAt(t-1))&&t--;let r=ue(e,t);for(t+=pe(r);t<e.length;){let i=ue(e,t);if(r==oe||i==oe||n&&ie(i))t+=pe(i),r=i;else if(ae(i)){let n=0,r=t-2;for(;r>=0&&ae(ue(e,r));)n++,r-=2;if(n%2==0)break;t+=2}else break}return t}function le(e,t,n){for(;t>1;){let r=ce(e,t-2,n);if(r<t)return r;t--}return 0}function ue(e,t){let n=e.charCodeAt(t);if(!fe(n)||t+1==e.length)return n;let r=e.charCodeAt(t+1);return de(r)?(n-55296<<10)+(r-56320)+65536:n}function de(e){return e>=56320&&e<57344}function fe(e){return e>=55296&&e<56320}function pe(e){return e<65536?1:2}var k=class e{lineAt(e){if(e<0||e>this.length)throw RangeError(`Invalid position ${e} in document of length ${this.length}`);return this.lineInner(e,!1,1,0)}line(e){if(e<1||e>this.lines)throw RangeError(`Invalid line number ${e} in ${this.lines}-line document`);return this.lineInner(e,!0,1,0)}replace(e,t,n){[e,t]=xe(this,e,t);let r=[];return this.decompose(0,e,r,2),n.length&&n.decompose(0,n.length,r,3),this.decompose(t,this.length,r,1),he.from(r,this.length-(t-e)+n.length)}append(e){return this.replace(this.length,this.length,e)}slice(e,t=this.length){[e,t]=xe(this,e,t);let n=[];return this.decompose(e,t,n,0),he.from(n,t-e)}eq(e){if(e==this)return!0;if(e.length!=this.length||e.lines!=this.lines)return!1;let t=this.scanIdentical(e,1),n=this.length-this.scanIdentical(e,-1),r=new j(this),i=new j(e);for(let e=t,a=t;;){if(r.next(e),i.next(e),e=0,r.lineBreak!=i.lineBreak||r.done!=i.done||r.value!=i.value)return!1;if(a+=r.value.length,r.done||a>=n)return!0}}iter(e=1){return new j(this,e)}iterRange(e,t=this.length){return new ve(this,e,t)}iterLines(e,t){let n;if(e==null)n=this.iter();else{t??=this.lines+1;let r=this.line(e).from;n=this.iterRange(r,Math.max(r,t==this.lines+1?this.length:t<=1?0:this.line(t-1).to))}return new ye(n)}toString(){return this.sliceString(0)}toJSON(){let e=[];return this.flatten(e),e}constructor(){}static of(t){if(t.length==0)throw RangeError(`A document must have at least one line`);return t.length==1&&!t[0]?e.empty:t.length<=32?new me(t):he.from(me.split(t,[]))}},me=class e extends k{constructor(e,t=ge(e)){super(),this.text=e,this.length=t}get lines(){return this.text.length}get children(){return null}lineInner(e,t,n,r){for(let i=0;;i++){let a=this.text[i],o=r+a.length;if((t?n:o)>=e)return new be(r,o,n,a);r=o+1,n++}}decompose(t,n,r,i){let a=t<=0&&n>=this.length?this:new e(_e(this.text,t,n),Math.min(n,this.length)-Math.max(0,t));if(i&1){let t=r.pop(),n=A(a.text,t.text.slice(),0,a.length);if(n.length<=32)r.push(new e(n,t.length+a.length));else{let t=n.length>>1;r.push(new e(n.slice(0,t)),new e(n.slice(t)))}}else r.push(a)}replace(t,n,r){if(!(r instanceof e))return super.replace(t,n,r);[t,n]=xe(this,t,n);let i=A(this.text,A(r.text,_e(this.text,0,t)),n),a=this.length+r.length-(n-t);return i.length<=32?new e(i,a):he.from(e.split(i,[]),a)}sliceString(e,t=this.length,n=`
`){[e,t]=xe(this,e,t);let r=``;for(let i=0,a=0;i<=t&&a<this.text.length;a++){let o=this.text[a],s=i+o.length;i>e&&a&&(r+=n),e<s&&t>i&&(r+=o.slice(Math.max(0,e-i),t-i)),i=s+1}return r}flatten(e){for(let t of this.text)e.push(t)}scanIdentical(){return 0}static split(t,n){let r=[],i=-1;for(let a of t)r.push(a),i+=a.length+1,r.length==32&&(n.push(new e(r,i)),r=[],i=-1);return i>-1&&n.push(new e(r,i)),n}},he=class e extends k{constructor(e,t){super(),this.children=e,this.length=t,this.lines=0;for(let t of e)this.lines+=t.lines}lineInner(e,t,n,r){for(let i=0;;i++){let a=this.children[i],o=r+a.length,s=n+a.lines-1;if((t?s:o)>=e)return a.lineInner(e,t,n,r);r=o+1,n=s+1}}decompose(e,t,n,r){for(let i=0,a=0;a<=t&&i<this.children.length;i++){let o=this.children[i],s=a+o.length;if(e<=s&&t>=a){let i=r&(a<=e|(s>=t?2:0));a>=e&&s<=t&&!i?n.push(o):o.decompose(e-a,t-a,n,i)}a=s+1}}replace(t,n,r){if([t,n]=xe(this,t,n),r.lines<this.lines)for(let i=0,a=0;i<this.children.length;i++){let o=this.children[i],s=a+o.length;if(t>=a&&n<=s){let c=o.replace(t-a,n-a,r),l=this.lines-o.lines+c.lines;if(c.lines<l>>4&&c.lines>l>>6){let a=this.children.slice();return a[i]=c,new e(a,this.length-(n-t)+r.length)}return super.replace(a,s,c)}a=s+1}return super.replace(t,n,r)}sliceString(e,t=this.length,n=`
`){[e,t]=xe(this,e,t);let r=``;for(let i=0,a=0;i<this.children.length&&a<=t;i++){let o=this.children[i],s=a+o.length;a>e&&i&&(r+=n),e<s&&t>a&&(r+=o.sliceString(e-a,t-a,n)),a=s+1}return r}flatten(e){for(let t of this.children)t.flatten(e)}scanIdentical(t,n){if(!(t instanceof e))return 0;let r=0,[i,a,o,s]=n>0?[0,0,this.children.length,t.children.length]:[this.children.length-1,t.children.length-1,-1,-1];for(;;i+=n,a+=n){if(i==o||a==s)return r;let e=this.children[i],c=t.children[a];if(e!=c)return r+e.scanIdentical(c,n);r+=e.length+1}}static from(t,n=t.reduce((e,t)=>e+t.length+1,-1)){let r=0;for(let e of t)r+=e.lines;if(r<32){let e=[];for(let n of t)n.flatten(e);return new me(e,n)}let i=Math.max(32,r>>5),a=i<<1,o=i>>1,s=[],c=0,l=-1,u=[];function d(t){let n;if(t.lines>a&&t instanceof e)for(let e of t.children)d(e);else t.lines>o&&(c>o||!c)?(f(),s.push(t)):t instanceof me&&c&&(n=u[u.length-1])instanceof me&&t.lines+n.lines<=32?(c+=t.lines,l+=t.length+1,u[u.length-1]=new me(n.text.concat(t.text),n.length+1+t.length)):(c+t.lines>i&&f(),c+=t.lines,l+=t.length+1,u.push(t))}function f(){c!=0&&(s.push(u.length==1?u[0]:e.from(u,l)),l=-1,c=u.length=0)}for(let e of t)d(e);return f(),s.length==1?s[0]:new e(s,n)}};k.empty=new me([``],0);function ge(e){let t=-1;for(let n of e)t+=n.length+1;return t}function A(e,t,n=0,r=1e9){for(let i=0,a=0,o=!0;a<e.length&&i<=r;a++){let s=e[a],c=i+s.length;c>=n&&(c>r&&(s=s.slice(0,r-i)),i<n&&(s=s.slice(n-i)),o?(t[t.length-1]+=s,o=!1):t.push(s)),i=c+1}return t}function _e(e,t,n){return A(e,[``],t,n)}var j=class{constructor(e,t=1){this.dir=t,this.done=!1,this.lineBreak=!1,this.value=``,this.nodes=[e],this.offsets=[t>0?1:(e instanceof me?e.text.length:e.children.length)<<1]}nextInner(e,t){for(this.done=this.lineBreak=!1;;){let n=this.nodes.length-1,r=this.nodes[n],i=this.offsets[n],a=i>>1,o=r instanceof me?r.text.length:r.children.length;if(a==(t>0?o:0)){if(n==0)return this.done=!0,this.value=``,this;t>0&&this.offsets[n-1]++,this.nodes.pop(),this.offsets.pop()}else if((i&1)==(t>0?0:1)){if(this.offsets[n]+=t,e==0)return this.lineBreak=!0,this.value=`
`,this;e--}else if(r instanceof me){let i=r.text[a+(t<0?-1:0)];if(this.offsets[n]+=t,i.length>Math.max(0,e))return this.value=e==0?i:t>0?i.slice(e):i.slice(0,i.length-e),this;e-=i.length}else{let i=r.children[a+(t<0?-1:0)];e>i.length?(e-=i.length,this.offsets[n]+=t):(t<0&&this.offsets[n]--,this.nodes.push(i),this.offsets.push(t>0?1:(i instanceof me?i.text.length:i.children.length)<<1))}}}next(e=0){return e<0&&(this.nextInner(-e,-this.dir),e=this.value.length),this.nextInner(e,this.dir)}},ve=class{constructor(e,t,n){this.value=``,this.done=!1,this.cursor=new j(e,t>n?-1:1),this.pos=t>n?e.length:0,this.from=Math.min(t,n),this.to=Math.max(t,n)}nextInner(e,t){if(t<0?this.pos<=this.from:this.pos>=this.to)return this.value=``,this.done=!0,this;e+=Math.max(0,t<0?this.pos-this.to:this.from-this.pos);let n=t<0?this.pos-this.from:this.to-this.pos;e>n&&(e=n),n-=e;let{value:r}=this.cursor.next(e);return this.pos+=(r.length+e)*t,this.value=r.length<=n?r:t<0?r.slice(r.length-n):r.slice(0,n),this.done=!this.value,this}next(e=0){return e<0?e=Math.max(e,this.from-this.pos):e>0&&(e=Math.min(e,this.to-this.pos)),this.nextInner(e,this.cursor.dir)}get lineBreak(){return this.cursor.lineBreak&&this.value!=``}},ye=class{constructor(e){this.inner=e,this.afterBreak=!0,this.value=``,this.done=!1}next(e=0){let{done:t,lineBreak:n,value:r}=this.inner.next(e);return t&&this.afterBreak?(this.value=``,this.afterBreak=!1):t?(this.done=!0,this.value=``):n?this.afterBreak?this.value=``:(this.afterBreak=!0,this.next()):(this.value=r,this.afterBreak=!1),this}get lineBreak(){return!1}};typeof Symbol<`u`&&(k.prototype[Symbol.iterator]=function(){return this.iter()},j.prototype[Symbol.iterator]=ve.prototype[Symbol.iterator]=ye.prototype[Symbol.iterator]=function(){return this});var be=class{constructor(e,t,n,r){this.from=e,this.to=t,this.number=n,this.text=r}get length(){return this.to-this.from}};function xe(e,t,n){return t=Math.max(0,Math.min(e.length,t)),[t,Math.max(t,Math.min(e.length,n))]}function Se(e,t,n=!0,r=!0){return se(e,t,n,r)}function Ce(e){return e>=56320&&e<57344}function we(e){return e>=55296&&e<56320}function M(e,t){let n=e.charCodeAt(t);if(!we(n)||t+1==e.length)return n;let r=e.charCodeAt(t+1);return Ce(r)?(n-55296<<10)+(r-56320)+65536:n}function Te(e){return e<=65535?String.fromCharCode(e):(e-=65536,String.fromCharCode((e>>10)+55296,(e&1023)+56320))}function Ee(e){return e<65536?1:2}var De=/\r\n?|\n/,N=(function(e){return e[e.Simple=0]=`Simple`,e[e.TrackDel=1]=`TrackDel`,e[e.TrackBefore=2]=`TrackBefore`,e[e.TrackAfter=3]=`TrackAfter`,e})(N||={}),Oe=class e{constructor(e){this.sections=e}get length(){let e=0;for(let t=0;t<this.sections.length;t+=2)e+=this.sections[t];return e}get newLength(){let e=0;for(let t=0;t<this.sections.length;t+=2){let n=this.sections[t+1];e+=n<0?this.sections[t]:n}return e}get empty(){return this.sections.length==0||this.sections.length==2&&this.sections[1]<0}iterGaps(e){for(let t=0,n=0,r=0;t<this.sections.length;){let i=this.sections[t++],a=this.sections[t++];a<0?(e(n,r,i),r+=i):r+=a,n+=i}}iterChangedRanges(e,t=!1){Me(this,e,t)}get invertedDesc(){let t=[];for(let e=0;e<this.sections.length;){let n=this.sections[e++],r=this.sections[e++];r<0?t.push(n,r):t.push(r,n)}return new e(t)}composeDesc(e){return this.empty?e:e.empty?this:Pe(this,e)}mapDesc(e,t=!1){return e.empty?this:Ne(this,e,t)}mapPos(e,t=-1,n=N.Simple){let r=0,i=0;for(let a=0;a<this.sections.length;){let o=this.sections[a++],s=this.sections[a++],c=r+o;if(s<0){if(c>e)return i+(e-r);i+=o}else{if(n!=N.Simple&&c>=e&&(n==N.TrackDel&&r<e&&c>e||n==N.TrackBefore&&r<e||n==N.TrackAfter&&c>e))return null;if(c>e||c==e&&t<0&&!o)return e==r||t<0?i:i+s;i+=s}r=c}if(e>r)throw RangeError(`Position ${e} is out of range for changeset of length ${r}`);return i}touchesRange(e,t=e){for(let n=0,r=0;n<this.sections.length&&r<=t;){let i=this.sections[n++],a=this.sections[n++],o=r+i;if(a>=0&&r<=t&&o>=e)return r<e&&o>t?`cover`:!0;r=o}return!1}toString(){let e=``;for(let t=0;t<this.sections.length;){let n=this.sections[t++],r=this.sections[t++];e+=(e?` `:``)+n+(r>=0?`:`+r:``)}return e}toJSON(){return this.sections}static fromJSON(t){if(!Array.isArray(t)||t.length%2||t.some(e=>typeof e!=`number`))throw RangeError(`Invalid JSON representation of ChangeDesc`);return new e(t)}static create(t){return new e(t)}},ke=class e extends Oe{constructor(e,t){super(e),this.inserted=t}apply(e){if(this.length!=e.length)throw RangeError(`Applying change set to a document with the wrong length`);return Me(this,(t,n,r,i,a)=>e=e.replace(r,r+(n-t),a),!1),e}mapDesc(e,t=!1){return Ne(this,e,t,!0)}invert(t){let n=this.sections.slice(),r=[];for(let e=0,i=0;e<n.length;e+=2){let a=n[e],o=n[e+1];if(o>=0){n[e]=o,n[e+1]=a;let s=e>>1;for(;r.length<s;)r.push(k.empty);r.push(a?t.slice(i,i+a):k.empty)}i+=a}return new e(n,r)}compose(e){return this.empty?e:e.empty?this:Pe(this,e,!0)}map(e,t=!1){return e.empty?this:Ne(this,e,t,!0)}iterChanges(e,t=!1){Me(this,e,t)}get desc(){return Oe.create(this.sections)}filter(t){let n=[],r=[],i=[],a=new Fe(this);e:for(let e=0,o=0;;){let s=e==t.length?1e9:t[e++];for(;o<s||o==s&&a.len==0;){if(a.done)break e;let e=Math.min(a.len,s-o);Ae(i,e,-1);let t=a.ins==-1?-1:a.off==0?a.ins:0;Ae(n,e,t),t>0&&je(r,n,a.text),a.forward(e),o+=e}let c=t[e++];for(;o<c;){if(a.done)break e;let e=Math.min(a.len,c-o);Ae(n,e,-1),Ae(i,e,a.ins==-1?-1:a.off==0?a.ins:0),a.forward(e),o+=e}}return{changes:new e(n,r),filtered:Oe.create(i)}}toJSON(){let e=[];for(let t=0;t<this.sections.length;t+=2){let n=this.sections[t],r=this.sections[t+1];r<0?e.push(n):r==0?e.push([n]):e.push([n].concat(this.inserted[t>>1].toJSON()))}return e}static of(t,n,r){let i=[],a=[],o=0,s=null;function c(t=!1){if(!t&&!i.length)return;o<n&&Ae(i,n-o,-1);let r=new e(i,a);s=s?s.compose(r.map(s)):r,i=[],a=[],o=0}function l(t){if(Array.isArray(t))for(let e of t)l(e);else if(t instanceof e){if(t.length!=n)throw RangeError(`Mismatched change set length (got ${t.length}, expected ${n})`);c(),s=s?s.compose(t.map(s)):t}else{let{from:e,to:s=e,insert:l}=t;if(e>s||e<0||s>n)throw RangeError(`Invalid change range ${e} to ${s} (in doc of length ${n})`);let u=l?typeof l==`string`?k.of(l.split(r||De)):l:k.empty,d=u.length;if(e==s&&d==0)return;e<o&&c(),e>o&&Ae(i,e-o,-1),Ae(i,s-e,d),je(a,i,u),o=s}}return l(t),c(!s),s}static empty(t){return new e(t?[t,-1]:[],[])}static fromJSON(t){if(!Array.isArray(t))throw RangeError(`Invalid JSON representation of ChangeSet`);let n=[],r=[];for(let e=0;e<t.length;e++){let i=t[e];if(typeof i==`number`)n.push(i,-1);else if(!Array.isArray(i)||typeof i[0]!=`number`||i.some((e,t)=>t&&typeof e!=`string`))throw RangeError(`Invalid JSON representation of ChangeSet`);else if(i.length==1)n.push(i[0],0);else{for(;r.length<e;)r.push(k.empty);r[e]=k.of(i.slice(1)),n.push(i[0],r[e].length)}}return new e(n,r)}static createSet(t,n){return new e(t,n)}};function Ae(e,t,n,r=!1){if(t==0&&n<=0)return;let i=e.length-2;i>=0&&n<=0&&n==e[i+1]?e[i]+=t:i>=0&&t==0&&e[i]==0?e[i+1]+=n:r?(e[i]+=t,e[i+1]+=n):e.push(t,n)}function je(e,t,n){if(n.length==0)return;let r=t.length-2>>1;if(r<e.length)e[e.length-1]=e[e.length-1].append(n);else{for(;e.length<r;)e.push(k.empty);e.push(n)}}function Me(e,t,n){let r=e.inserted;for(let i=0,a=0,o=0;o<e.sections.length;){let s=e.sections[o++],c=e.sections[o++];if(c<0)i+=s,a+=s;else{let l=i,u=a,d=k.empty;for(;l+=s,u+=c,c&&r&&(d=d.append(r[o-2>>1])),!(n||o==e.sections.length||e.sections[o+1]<0);)s=e.sections[o++],c=e.sections[o++];t(i,l,a,u,d),i=l,a=u}}}function Ne(e,t,n,r=!1){let i=[],a=r?[]:null,o=new Fe(e),s=new Fe(t);for(let e=-1;;)if(o.done&&s.len||s.done&&o.len)throw Error(`Mismatched change set lengths`);else if(o.ins==-1&&s.ins==-1){let e=Math.min(o.len,s.len);Ae(i,e,-1),o.forward(e),s.forward(e)}else if(s.ins>=0&&(o.ins<0||e==o.i||o.off==0&&(s.len<o.len||s.len==o.len&&!n))){let t=s.len;for(Ae(i,s.ins,-1);t;){let n=Math.min(o.len,t);o.ins>=0&&e<o.i&&o.len<=n&&(Ae(i,0,o.ins),a&&je(a,i,o.text),e=o.i),o.forward(n),t-=n}s.next()}else if(o.ins>=0){let t=0,n=o.len;for(;n;)if(s.ins==-1){let e=Math.min(n,s.len);t+=e,n-=e,s.forward(e)}else if(s.ins==0&&s.len<n)n-=s.len,s.next();else break;Ae(i,t,e<o.i?o.ins:0),a&&e<o.i&&je(a,i,o.text),e=o.i,o.forward(o.len-n)}else if(o.done&&s.done)return a?ke.createSet(i,a):Oe.create(i);else throw Error(`Mismatched change set lengths`)}function Pe(e,t,n=!1){let r=[],i=n?[]:null,a=new Fe(e),o=new Fe(t);for(let e=!1;;)if(a.done&&o.done)return i?ke.createSet(r,i):Oe.create(r);else if(a.ins==0)Ae(r,a.len,0,e),a.next();else if(o.len==0&&!o.done)Ae(r,0,o.ins,e),i&&je(i,r,o.text),o.next();else if(a.done||o.done)throw Error(`Mismatched change set lengths`);else{let t=Math.min(a.len2,o.len),n=r.length;if(a.ins==-1){let n=o.ins==-1?-1:o.off?0:o.ins;Ae(r,t,n,e),i&&n&&je(i,r,o.text)}else o.ins==-1?(Ae(r,a.off?0:a.len,t,e),i&&je(i,r,a.textBit(t))):(Ae(r,a.off?0:a.len,o.off?0:o.ins,e),i&&!o.off&&je(i,r,o.text));e=(a.ins>t||o.ins>=0&&o.len>t)&&(e||r.length>n),a.forward2(t),o.forward(t)}}var Fe=class{constructor(e){this.set=e,this.i=0,this.next()}next(){let{sections:e}=this.set;this.i<e.length?(this.len=e[this.i++],this.ins=e[this.i++]):(this.len=0,this.ins=-2),this.off=0}get done(){return this.ins==-2}get len2(){return this.ins<0?this.len:this.ins}get text(){let{inserted:e}=this.set,t=this.i-2>>1;return t>=e.length?k.empty:e[t]}textBit(e){let{inserted:t}=this.set,n=this.i-2>>1;return n>=t.length&&!e?k.empty:t[n].slice(this.off,e==null?void 0:this.off+e)}forward(e){e==this.len?this.next():(this.len-=e,this.off+=e)}forward2(e){this.ins==-1?this.forward(e):e==this.ins?this.next():(this.ins-=e,this.off+=e)}},Ie=class e{constructor(e,t,n,r){this.from=e,this.to=t,this.flags=n,this.goalColumn=r}get anchor(){return this.flags&32?this.to:this.from}get head(){return this.flags&32?this.from:this.to}get empty(){return this.from==this.to}get assoc(){return this.flags&8?-1:this.flags&16?1:0}get undirectional(){return(this.flags&64)>0}get bidiLevel(){let e=this.flags&7;return e==7?null:e}map(t,n=-1){let r,i;return this.empty?r=i=t.mapPos(this.from,n):(r=t.mapPos(this.from,1),i=t.mapPos(this.to,-1)),r==this.from&&i==this.to?this:new e(r,i,this.flags,this.goalColumn)}extend(e,t=e,n=0){if(e<=this.anchor&&t>=this.anchor)return P.range(e,t,void 0,void 0,n);let r=Math.abs(e-this.anchor)>Math.abs(t-this.anchor)?e:t;return P.range(this.anchor,r,void 0,void 0,n)}eq(e,t=!1){return this.anchor==e.anchor&&this.head==e.head&&this.goalColumn==e.goalColumn&&(!t||!this.empty||this.assoc==e.assoc)}toJSON(){return{anchor:this.anchor,head:this.head}}static fromJSON(e){if(!e||typeof e.anchor!=`number`||typeof e.head!=`number`)throw RangeError(`Invalid JSON representation for SelectionRange`);return P.range(e.anchor,e.head)}static create(t,n,r,i){return new e(t,n,r,i)}},P=class e{constructor(e,t){this.ranges=e,this.mainIndex=t}map(t,n=-1){return t.empty?this:e.create(this.ranges.map(e=>e.map(t,n)),this.mainIndex)}eq(e,t=!1){if(this.ranges.length!=e.ranges.length||this.mainIndex!=e.mainIndex)return!1;for(let n=0;n<this.ranges.length;n++)if(!this.ranges[n].eq(e.ranges[n],t))return!1;return!0}get main(){return this.ranges[this.mainIndex]}asSingle(){return this.ranges.length==1?this:new e([this.main],0)}addRange(t,n=!0){return e.create([t].concat(this.ranges),n?0:this.mainIndex+1)}replaceRange(t,n=this.mainIndex){let r=this.ranges.slice();return r[n]=t,e.create(r,this.mainIndex)}toJSON(){return{ranges:this.ranges.map(e=>e.toJSON()),main:this.mainIndex}}static fromJSON(t){if(!t||!Array.isArray(t.ranges)||typeof t.main!=`number`||t.main>=t.ranges.length)throw RangeError(`Invalid JSON representation for EditorSelection`);return new e(t.ranges.map(e=>Ie.fromJSON(e)),t.main)}static single(t,n=t){return new e([e.range(t,n)],0)}static create(t,n=0){if(t.length==0)throw RangeError(`A selection needs at least one range`);for(let r=0,i=0;i<t.length;i++){let a=t[i];if(a.empty?a.from<=r:a.from<r)return e.normalized(t.slice(),n);r=a.to}return new e(t,n)}static cursor(e,t=0,n,r){return Ie.create(e,e,(t==0?0:t<0?8:16)|(n==null?7:Math.min(6,n)),r)}static range(e,t,n,r,i){let a=r==null?7:Math.min(6,r);return!i&&e!=t&&(i=t<e?1:-1),i&&(a|=i<0?8:16),t<e?Ie.create(t,e,a|32,n):Ie.create(e,t,a,n)}static undirectionalRange(e,t){return Ie.create(e,t,64,void 0)}static normalized(t,n=0){let r=t[n];t.sort((e,t)=>e.from-t.from),n=t.indexOf(r);for(let r=1;r<t.length;r++){let i=t[r],a=t[r-1];if(i.empty?i.from<=a.to:i.from<a.to){let o=a.from,s=Math.max(i.to,a.to);r<=n&&n--,t.splice(--r,2,i.anchor>i.head?e.range(s,o):e.range(o,s))}}return new e(t,n)}};function Le(e,t){for(let n of e.ranges)if(n.to>t)throw RangeError(`Selection points outside of document`)}var Re=0,F=class e{constructor(e,t,n,r,i){this.combine=e,this.compareInput=t,this.compare=n,this.isStatic=r,this.id=Re++,this.default=e([]),this.extensions=typeof i==`function`?i(this):i}get reader(){return this}static define(t={}){return new e(t.combine||(e=>e),t.compareInput||((e,t)=>e===t),t.compare||(t.combine?(e,t)=>e===t:ze),!!t.static,t.enables)}of(e){return new Be([],this,0,e)}compute(e,t){if(this.isStatic)throw Error(`Can't compute a static facet`);return new Be(e,this,1,t)}computeN(e,t){if(this.isStatic)throw Error(`Can't compute a static facet`);return new Be(e,this,2,t)}from(e,t){return t||=e=>e,this.compute([e],n=>t(n.field(e)))}};function ze(e,t){return e==t||e.length==t.length&&e.every((e,n)=>e===t[n])}var Be=class{constructor(e,t,n,r){this.dependencies=e,this.facet=t,this.type=n,this.value=r,this.id=Re++}dynamicSlot(e){let t=this.value,n=this.facet.compareInput,r=this.id,i=e[r]>>1,a=this.type==2,o=!1,s=!1,c=[];for(let t of this.dependencies)t==`doc`?o=!0:t==`selection`?s=!0:(e[t.id]??1)&1||c.push(e[t.id]);return{create(e){return e.values[i]=t(e),1},update(e,r){if(o&&r.docChanged||s&&(r.docChanged||r.selection)||He(e,c)){let r=t(e);if(a?!Ve(r,e.values[i],n):!n(r,e.values[i]))return e.values[i]=r,1}return 0},reconfigure:(e,o)=>{let s,c=o.config.address[r];if(c!=null){let r=tt(o,c);if(this.dependencies.every(t=>t instanceof F?o.facet(t)===e.facet(t):t instanceof Ge?o.field(t,!1)==e.field(t,!1):!0)||(a?Ve(s=t(e),r,n):n(s=t(e),r)))return e.values[i]=r,0}else s=t(e);return e.values[i]=s,1}}}get extension(){return this}};function Ve(e,t,n){if(e.length!=t.length)return!1;for(let r=0;r<e.length;r++)if(!n(e[r],t[r]))return!1;return!0}function He(e,t){let n=!1;for(let r of t)et(e,r)&1&&(n=!0);return n}function Ue(e,t,n){let r=n.map(t=>e[t.id]),i=n.map(e=>e.type),a=r.filter(e=>!(e&1)),o=e[t.id]>>1;function s(e){let n=[];for(let t=0;t<r.length;t++){let a=tt(e,r[t]);if(i[t]==2)for(let e of a)n.push(e);else n.push(a)}return t.combine(n)}return{create(e){for(let t of r)et(e,t);return e.values[o]=s(e),1},update(e,n){if(!He(e,a))return 0;let r=s(e);return t.compare(r,e.values[o])?0:(e.values[o]=r,1)},reconfigure(e,i){let a=He(e,r),c=i.config.facets[t.id],l=i.facet(t);if(c&&!a&&ze(n,c))return e.values[o]=l,0;let u=s(e);return t.compare(u,l)?(e.values[o]=l,0):(e.values[o]=u,1)}}}var We=F.define({static:!0}),Ge=class e{constructor(e,t,n,r,i){this.id=e,this.createF=t,this.updateF=n,this.compareF=r,this.spec=i,this.provides=void 0}static define(t){let n=new e(Re++,t.create,t.update,t.compare||((e,t)=>e===t),t);return t.provide&&(n.provides=t.provide(n)),n}create(e){return(e.facet(We).find(e=>e.field==this)?.create||this.createF)(e)}slot(e){let t=e[this.id]>>1;return{create:e=>(e.values[t]=this.create(e),1),update:(e,n)=>{let r=e.values[t],i=this.updateF(r,n);return this.compareF(r,i)?0:(e.values[t]=i,1)},reconfigure:(e,n)=>{let r=e.facet(We),i=n.facet(We),a;return(a=r.find(e=>e.field==this))&&a!=i.find(e=>e.field==this)?(e.values[t]=a.create(e),1):n.config.address[this.id]==null?(e.values[t]=this.create(e),1):(e.values[t]=n.field(this),0)}}}init(e){return[this,We.of({field:this,create:e})]}get extension(){return this}},Ke={lowest:4,low:3,default:2,high:1,highest:0};function qe(e){return t=>new Ye(t,e)}var Je={highest:qe(Ke.highest),high:qe(Ke.high),default:qe(Ke.default),low:qe(Ke.low),lowest:qe(Ke.lowest)},Ye=class{constructor(e,t){this.inner=e,this.prec=t}get extension(){return this}},Xe=class e{of(e){return new Ze(this,e)}reconfigure(t){return e.reconfigure.of({compartment:this,extension:t})}get(e){return e.config.compartments.get(this)}},Ze=class{constructor(e,t){this.compartment=e,this.inner=t}get extension(){return this}},Qe=class e{constructor(e,t,n,r,i,a){for(this.base=e,this.compartments=t,this.dynamicSlots=n,this.address=r,this.staticValues=i,this.facets=a,this.statusTemplate=[];this.statusTemplate.length<n.length;)this.statusTemplate.push(0)}staticFacet(e){let t=this.address[e.id];return t==null?e.default:this.staticValues[t>>1]}static resolve(t,n,r){let i=[],a=Object.create(null),o=new Map;for(let e of $e(t,n,o))e instanceof Ge?i.push(e):(a[e.facet.id]||(a[e.facet.id]=[])).push(e);let s=Object.create(null),c=[],l=[];for(let e of i)s[e.id]=l.length<<1,l.push(t=>e.slot(t));let u=r?.config.facets;for(let e in a){let t=a[e],n=t[0].facet,i=u&&u[e]||[];if(t.every(e=>e.type==0)){if(s[n.id]=c.length<<1|1,ze(i,t))c.push(r.facet(n));else{let e=n.combine(t.map(e=>e.value));c.push(r&&n.compare(e,r.facet(n))?r.facet(n):e)}}else{for(let e of t)e.type==0?(s[e.id]=c.length<<1|1,c.push(e.value)):(s[e.id]=l.length<<1,l.push(t=>e.dynamicSlot(t)));s[n.id]=l.length<<1,l.push(e=>Ue(e,n,t))}}let d=l.map(e=>e(s));return new e(t,o,d,s,c,a)}};function $e(e,t,n){let r=[[],[],[],[],[]],i=new Map;function a(e,o){let s=i.get(e);if(s!=null){if(s<=o)return;let t=r[s].indexOf(e);t>-1&&r[s].splice(t,1),e instanceof Ze&&n.delete(e.compartment)}if(i.set(e,o),Array.isArray(e))for(let t of e)a(t,o);else if(e instanceof Ze){if(n.has(e.compartment))throw RangeError(`Duplicate use of compartment in extensions`);let r=t.get(e.compartment)||e.inner;n.set(e.compartment,r),a(r,o)}else if(e instanceof Ye)a(e.inner,e.prec);else if(e instanceof Ge)r[o].push(e),e.provides&&a(e.provides,o);else if(e instanceof Be)r[o].push(e),e.facet.extensions&&a(e.facet.extensions,Ke.default);else{let t=e.extension;if(!t)throw Error(`Unrecognized extension value in extension set (${e}).`);if(t==e)throw Error(`Unrecognized extension value in extension set (${e}). This sometimes happens because multiple instances of @codemirror/state are loaded, breaking instanceof checks.`);a(t,o)}}return a(e,Ke.default),r.reduce((e,t)=>e.concat(t))}function et(e,t){if(t&1)return 2;let n=t>>1,r=e.status[n];if(r==4)throw Error(`Cyclic dependency between fields and/or facets`);if(r&2)return r;e.status[n]=4;let i=e.computeSlot(e,e.config.dynamicSlots[n]);return e.status[n]=2|i}function tt(e,t){return t&1?e.config.staticValues[t>>1]:e.values[t>>1]}var nt=F.define(),rt=F.define({combine:e=>e.some(e=>e),static:!0}),it=F.define({combine:e=>e.length?e[0]:void 0,static:!0}),at=F.define(),ot=F.define(),st=F.define(),ct=F.define({combine:e=>e.length?e[0]:!1}),lt=class{constructor(e,t){this.type=e,this.value=t}static define(){return new ut}},ut=class{of(e){return new lt(this,e)}},dt=class{constructor(e){this.map=e}of(e){return new I(this,e)}},I=class e{constructor(e,t){this.type=e,this.value=t}map(t){let n=this.type.map(this.value,t);return n===void 0?void 0:n==this.value?this:new e(this.type,n)}is(e){return this.type==e}static define(e={}){return new dt(e.map||(e=>e))}static mapEffects(e,t){if(!e.length)return e;let n=[];for(let r of e){let e=r.map(t);e&&n.push(e)}return n}};I.reconfigure=I.define(),I.appendConfig=I.define();var ft=class e{constructor(t,n,r,i,a,o){this.startState=t,this.changes=n,this.selection=r,this.effects=i,this.annotations=a,this.scrollIntoView=o,this._doc=null,this._state=null,r&&Le(r,n.newLength),a.some(t=>t.type==e.time)||(this.annotations=a.concat(e.time.of(Date.now())))}static create(t,n,r,i,a,o){return new e(t,n,r,i,a,o)}get newDoc(){return this._doc||=this.changes.apply(this.startState.doc)}get newSelection(){return this.selection||this.startState.selection.map(this.changes)}get state(){return this._state||this.startState.applyTransaction(this),this._state}annotation(e){for(let t of this.annotations)if(t.type==e)return t.value}get docChanged(){return!this.changes.empty}get reconfigured(){return this.startState.config!=this.state.config}isUserEvent(t){let n=this.annotation(e.userEvent);return!!(n&&(n==t||n.length>t.length&&n.slice(0,t.length)==t&&n[t.length]==`.`))}};ft.time=lt.define(),ft.userEvent=lt.define(),ft.addToHistory=lt.define(),ft.remote=lt.define();function pt(e,t){let n=[];for(let r=0,i=0;;){let a,o;if(r<e.length&&(i==t.length||t[i]>=e[r]))a=e[r++],o=e[r++];else if(i<t.length)a=t[i++],o=t[i++];else return n;!n.length||n[n.length-1]<a?n.push(a,o):n[n.length-1]<o&&(n[n.length-1]=o)}}function mt(e,t,n){let r,i,a;return n?(r=t.changes,i=ke.empty(t.changes.length),a=e.changes.compose(t.changes)):(r=t.changes.map(e.changes),i=e.changes.mapDesc(t.changes,!0),a=e.changes.compose(r)),{changes:a,selection:t.selection?t.selection.map(i):e.selection?.map(r),effects:I.mapEffects(e.effects,r).concat(I.mapEffects(t.effects,i)),annotations:e.annotations.length?e.annotations.concat(t.annotations):t.annotations,scrollIntoView:e.scrollIntoView||t.scrollIntoView}}function ht(e,t,n){let r=t.selection,i=bt(t.annotations);return t.userEvent&&(i=i.concat(ft.userEvent.of(t.userEvent))),{changes:t.changes instanceof ke?t.changes:ke.of(t.changes||[],n,e.facet(it)),selection:r&&(r instanceof P?r:P.single(r.anchor,r.head)),effects:bt(t.effects),annotations:i,scrollIntoView:!!t.scrollIntoView}}function gt(e,t,n){let r=ht(e,t.length?t[0]:{},e.doc.length);t.length&&t[0].filter===!1&&(n=!1);for(let i=1;i<t.length;i++){t[i].filter===!1&&(n=!1);let a=!!t[i].sequential;r=mt(r,ht(e,t[i],a?r.changes.newLength:e.doc.length),a)}let i=ft.create(e,r.changes,r.selection,r.effects,r.annotations,r.scrollIntoView);return vt(n?_t(i):i)}function _t(e){let t=e.startState,n=!0;for(let r of t.facet(at)){let t=r(e);if(t===!1){n=!1;break}Array.isArray(t)&&(n=n===!0?t:pt(n,t))}if(n!==!0){let r,i;if(n===!1)i=e.changes.invertedDesc,r=ke.empty(t.doc.length);else{let t=e.changes.filter(n);r=t.changes,i=t.filtered.mapDesc(t.changes).invertedDesc}e=ft.create(t,r,e.selection&&e.selection.map(i),I.mapEffects(e.effects,i),e.annotations,e.scrollIntoView)}let r=t.facet(ot);for(let n=r.length-1;n>=0;n--){let i=r[n](e);e=i instanceof ft?i:Array.isArray(i)&&i.length==1&&i[0]instanceof ft?i[0]:gt(t,bt(i),!1)}return e}function vt(e){let t=e.startState,n=t.facet(st),r=e;for(let i=n.length-1;i>=0;i--){let a=n[i](e);a&&Object.keys(a).length&&(r=mt(r,ht(t,a,e.changes.newLength),!0))}return r==e?e:ft.create(t,e.changes,e.selection,r.effects,r.annotations,r.scrollIntoView)}var yt=[];function bt(e){return e==null?yt:Array.isArray(e)?e:[e]}var L=(function(e){return e[e.Word=0]=`Word`,e[e.Space=1]=`Space`,e[e.Other=2]=`Other`,e})(L||={}),xt=/[\u00df\u0587\u0590-\u05f4\u0600-\u06ff\u3040-\u309f\u30a0-\u30ff\u3400-\u4db5\u4e00-\u9fcc\uac00-\ud7af]/,St;try{St=RegExp(`[\\p{Alphabetic}\\p{Number}_]`,`u`)}catch{}function Ct(e){if(St)return St.test(e);for(let t=0;t<e.length;t++){let n=e[t];if(/\w/.test(n)||n>``&&(n.toUpperCase()!=n.toLowerCase()||xt.test(n)))return!0}return!1}function wt(e){return t=>{if(!/\S/.test(t))return L.Space;if(Ct(t))return L.Word;for(let n=0;n<e.length;n++)if(t.indexOf(e[n])>-1)return L.Word;return L.Other}}var R=class e{constructor(e,t,n,r,i,a){this.config=e,this.doc=t,this.selection=n,this.values=r,this.status=e.statusTemplate.slice(),this.computeSlot=i,a&&(a._state=this);for(let e=0;e<this.config.dynamicSlots.length;e++)et(this,e<<1);this.computeSlot=null}field(e,t=!0){let n=this.config.address[e.id];if(n==null){if(t)throw RangeError(`Field is not present in this state`)}else return et(this,n),tt(this,n)}update(...e){return gt(this,e,!0)}applyTransaction(t){let n=this.config,{base:r,compartments:i}=n;for(let e of t.effects)e.is(Xe.reconfigure)?(n&&=(i=new Map,n.compartments.forEach((e,t)=>i.set(t,e)),null),i.set(e.value.compartment,e.value.extension)):e.is(I.reconfigure)?(n=null,r=e.value):e.is(I.appendConfig)&&(n=null,r=bt(r).concat(e.value));let a;n?a=t.startState.values.slice():(n=Qe.resolve(r,i,this),a=new e(n,this.doc,this.selection,n.dynamicSlots.map(()=>null),(e,t)=>t.reconfigure(e,this),null).values);let o=t.startState.facet(rt)?t.newSelection:t.newSelection.asSingle();new e(n,t.newDoc,o,a,(e,n)=>n.update(e,t),t)}replaceSelection(e){return typeof e==`string`&&(e=this.toText(e)),this.changeByRange(t=>({changes:{from:t.from,to:t.to,insert:e},range:P.cursor(t.from+e.length,-1)}))}changeByRange(e){let t=this.selection,n=e(t.ranges[0]),r=this.changes(n.changes),i=[n.range],a=bt(n.effects);for(let n=1;n<t.ranges.length;n++){let o=e(t.ranges[n]),s=this.changes(o.changes),c=s.map(r);for(let e=0;e<n;e++)i[e]=i[e].map(c);let l=r.mapDesc(s,!0);i.push(o.range.map(l)),r=r.compose(c),a=I.mapEffects(a,c).concat(I.mapEffects(bt(o.effects),l))}return{changes:r,selection:P.create(i,t.mainIndex),effects:a}}changes(t=[]){return t instanceof ke?t:ke.of(t,this.doc.length,this.facet(e.lineSeparator))}toText(t){return k.of(t.split(this.facet(e.lineSeparator)||De))}sliceDoc(e=0,t=this.doc.length){return this.doc.sliceString(e,t,this.lineBreak)}facet(e){let t=this.config.address[e.id];return t==null?e.default:(et(this,t),tt(this,t))}toJSON(e){let t={doc:this.sliceDoc(),selection:this.selection.toJSON()};if(e)for(let n in e){let r=e[n];r instanceof Ge&&this.config.address[r.id]!=null&&(t[n]=r.spec.toJSON(this.field(e[n]),this))}return t}static fromJSON(t,n={},r){if(!t||typeof t.doc!=`string`)throw RangeError(`Invalid JSON representation for EditorState`);let i=[];if(r){for(let e in r)if(Object.prototype.hasOwnProperty.call(t,e)){let n=r[e],a=t[e];i.push(n.init(e=>n.spec.fromJSON(a,e)))}}return e.create({doc:t.doc,selection:P.fromJSON(t.selection),extensions:n.extensions?i.concat([n.extensions]):i})}static create(t={}){let n=Qe.resolve(t.extensions||[],new Map),r=t.doc instanceof k?t.doc:k.of((t.doc||``).split(n.staticFacet(e.lineSeparator)||De)),i=t.selection?t.selection instanceof P?t.selection:P.single(t.selection.anchor,t.selection.head):P.single(0);return Le(i,r.length),n.staticFacet(rt)||(i=i.asSingle()),new e(n,r,i,n.dynamicSlots.map(()=>null),(e,t)=>t.create(e),null)}get tabSize(){return this.facet(e.tabSize)}get lineBreak(){return this.facet(e.lineSeparator)||`
`}get readOnly(){return this.facet(ct)}phrase(t,...n){for(let n of this.facet(e.phrases))if(Object.prototype.hasOwnProperty.call(n,t)){t=n[t];break}return n.length&&(t=t.replace(/\$(\$|\d*)/g,(e,t)=>{if(t==`$`)return`$`;let r=+(t||1);return!r||r>n.length?e:n[r-1]})),t}languageDataAt(e,t,n=-1){let r=[];for(let i of this.facet(nt))for(let a of i(this,t,n))Object.prototype.hasOwnProperty.call(a,e)&&r.push(a[e]);return r}charCategorizer(e){let t=this.languageDataAt(`wordChars`,e);return wt(t.length?t[0]:``)}wordAt(e){let{text:t,from:n,length:r}=this.doc.lineAt(e),i=this.charCategorizer(e),a=e-n,o=e-n;for(;a>0;){let e=Se(t,a,!1);if(i(t.slice(e,a))!=L.Word)break;a=e}for(;o<r;){let e=Se(t,o);if(i(t.slice(o,e))!=L.Word)break;o=e}return a==o?null:P.range(a+n,o+n)}};R.allowMultipleSelections=rt,R.tabSize=F.define({combine:e=>e.length?e[0]:4}),R.lineSeparator=it,R.readOnly=ct,R.phrases=F.define({compare(e,t){let n=Object.keys(e),r=Object.keys(t);return n.length==r.length&&n.every(n=>e[n]==t[n])}}),R.languageData=nt,R.changeFilter=at,R.transactionFilter=ot,R.transactionExtender=st,Xe.reconfigure=I.define();function Tt(e,t,n={}){let r={};for(let t of e)for(let e of Object.keys(t)){let i=t[e],a=r[e];if(a===void 0)r[e]=i;else if(a!==i&&i!==void 0){if(Object.hasOwnProperty.call(n,e))r[e]=n[e](a,i);else throw Error(`Config merge conflict for field `+e)}}for(let e in t)r[e]===void 0&&(r[e]=t[e]);return r}var Et=class{eq(e){return this==e}range(e,t=e){return Ot.create(e,t,this)}};Et.prototype.startSide=Et.prototype.endSide=0,Et.prototype.point=!1,Et.prototype.mapMode=N.TrackDel;function Dt(e,t){return e==t||e.constructor==t.constructor&&e.eq(t)}var Ot=class e{constructor(e,t,n){this.from=e,this.to=t,this.value=n}static create(t,n,r){return new e(t,n,r)}};function kt(e,t){return e.from-t.from||e.value.startSide-t.value.startSide}var At=class e{constructor(e,t,n,r){this.from=e,this.to=t,this.value=n,this.maxPoint=r}get length(){return jt(this.to)}findIndex(e,t,n,r=0){let i=n?this.to:this.from;for(let a=r,o=i.length;;){if(a==o)return a;let r=a+o>>1,s=i[r]-e||(n?this.value[r].endSide:this.value[r].startSide)-t;if(r==a)return s>=0?a:o;s>=0?o=r:a=r+1}}between(e,t,n,r){for(let i=this.findIndex(t,-1e9,!0),a=this.findIndex(n,1e9,!1,i);i<a;i++)if(r(this.from[i]+e,this.to[i]+e,this.value[i])===!1)return!1}map(t,n,r,i,a){let o=[],s=[],c=[],l=-1,u=-1;e:for(let e=0;e<this.value.length;e++){let d=this.value[e],f=this.from[e]+t,p=this.to[e]+t,m,h;if(f==p){let e=n.mapPos(f,d.startSide,d.mapMode);if(e==null||(m=h=e,d.startSide!=d.endSide&&(h=n.mapPos(f,d.endSide),h<m)))continue}else if(m=n.mapPos(f,d.startSide),h=n.mapPos(p,d.endSide),m>h||m==h&&d.startSide>0&&d.endSide<=0)continue;if(!((h-m||d.endSide-d.startSide)<0)){if(l<0&&(l=m),d.point&&(u=Math.max(u,h-m)),(m-r||d.startSide-i)>=0)o.push(d),s.push(m-l),c.push(h-l),r=h,i=d.endSide;else{if(m==h)for(let e=o.length;e>0;e--){if((m-(c[e-1]+l)||d.startSide-o[e-1].endSide)>=0){o.splice(e,0,d),s.splice(e,0,m-l),c.splice(e,0,h-l);continue e}if((m-(s[e-1]+l)||d.endSide-o[e-1].startSide)>0)break}a(m,h,d)}}}return{mapped:o.length?new e(s,c,o,u):null,pos:l}}},z=class e{constructor(e,t,n,r){this.chunkPos=e,this.chunk=t,this.nextLayer=n,this.maxPoint=r}static create(t,n,r,i){return new e(t,n,r,i)}get length(){let e=this.chunk.length-1;return e<0?0:Math.max(this.chunkEnd(e),this.nextLayer.length)}get size(){if(this.isEmpty)return 0;let e=this.nextLayer.size;for(let t of this.chunk)e+=t.value.length;return e}chunkEnd(e){return this.chunkPos[e]+this.chunk[e].length}update(t){let{add:n=[],sort:r=!1,filterFrom:i=0,filterTo:a=this.length}=t,o=t.filter;if(n.length==0&&!o)return this;if(r&&(n=n.slice().sort(kt)),this.isEmpty)return n.length?e.of(n):this;let s=new Ft(this,null,-1).goto(0),c=0,l=[],u=new Nt;for(;s.value||c<n.length;)if(c<n.length&&(s.from-n[c].from||s.startSide-n[c].value.startSide)>=0){let e=n[c++];u.addInner(e.from,e.to,e.value,!1)||l.push(e)}else s.rangeIndex==1&&s.chunkIndex<this.chunk.length&&(c==n.length||this.chunkEnd(s.chunkIndex)<n[c].from)&&(!o||i>this.chunkEnd(s.chunkIndex)||a<this.chunkPos[s.chunkIndex])&&u.addChunk(this.chunkPos[s.chunkIndex],this.chunk[s.chunkIndex])?s.nextChunk():((!o||i>s.to||a<s.from||o(s.from,s.to,s.value))&&(u.addInner(s.from,s.to,s.value,!1)||l.push(Ot.create(s.from,s.to,s.value))),s.next());return u.finishInner(this.nextLayer.isEmpty&&!l.length?e.empty:this.nextLayer.update({add:l,filter:o,filterFrom:i,filterTo:a}))}map(t){if(t.empty||this.isEmpty)return this;let n=[],r=[],i=-1,a,o=(e,t,n)=>{a||=new Nt,a.addRange(e,t,n,!1)};for(let e=0;e<this.chunk.length;e++){let a=this.chunkPos[e],s=this.chunk[e],c=t.touchesRange(a,a+s.length);if(c===!1)i=Math.max(i,s.maxPoint),n.push(s),r.push(t.mapPos(a));else if(c===!0){let[e,c]=n.length?[jt(r)+jt(n).length,jt(jt(n).value).endSide]:[-1,-1],{mapped:l,pos:u}=s.map(a,t,e,c,o);l&&(i=Math.max(i,l.maxPoint),n.push(l),r.push(u))}}let s=this.nextLayer.map(t);return a&&(s=a.finishInner(s)),n.length==0?s:new e(r,n,s||e.empty,i)}between(e,t,n){if(!this.isEmpty){for(let r=0;r<this.chunk.length;r++){let i=this.chunkPos[r],a=this.chunk[r];if(t>=i&&e<=i+a.length&&a.between(i,e-i,t-i,n)===!1)return}this.nextLayer.between(e,t,n)}}iter(e=0){return It.from([this]).goto(e)}get isEmpty(){return this.nextLayer==this}static iter(e,t=0){return It.from(e).goto(t)}static compare(e,t,n,r,i=-1){let a=e.filter(e=>e.maxPoint>0||!e.isEmpty&&e.maxPoint>=i),o=t.filter(e=>e.maxPoint>0||!e.isEmpty&&e.maxPoint>=i),s=Pt(a,o,n),c=new Rt(a,s,i),l=new Rt(o,s,i);n.iterGaps((e,t,n)=>zt(c,e,l,t,n,r)),n.empty&&n.length==0&&zt(c,0,l,0,0,r)}static eq(e,t,n=0,r){r??=1e9-1;let i=e.filter(e=>!e.isEmpty&&t.indexOf(e)<0),a=t.filter(t=>!t.isEmpty&&e.indexOf(t)<0);if(i.length!=a.length)return!1;if(!i.length)return!0;let o=Pt(i,a),s=new Rt(i,o,0).goto(n),c=new Rt(a,o,0).goto(n);for(;;){if(s.to!=c.to||!Bt(s.active,c.active)||s.point&&(!c.point||!Dt(s.point,c.point)))return!1;if(s.to>r)return!0;s.next(),c.next()}}static spans(e,t,n,r,i=-1){let a=new Rt(e,null,i).goto(t),o=t,s=a.openStart;for(;;){let e=Math.min(a.to,n);if(a.point){let n=a.activeForPoint(a.to),i=a.pointFrom<t?n.length+1:a.point.startSide<0?n.length:Math.min(n.length,s);r.point(o,e,a.point,n,i,a.pointRank),s=Math.min(a.openEnd(e),n.length)}else e>o&&(r.span(o,e,a.active,s),s=a.openEnd(e));if(a.to>n)return s+(a.point&&a.to>n?1:0);o=a.to,a.next()}}static of(e,t=!1){let n=new Nt;for(let r of e instanceof Ot?[e]:t?Mt(e):e)n.add(r.from,r.to,r.value);return n.finish()}static join(t){if(!t.length)return e.empty;let n=jt(t);for(let r=t.length-2;r>=0;r--)for(let i=t[r];i!=e.empty;i=i.nextLayer)n=new e(i.chunkPos,i.chunk,n,Math.max(i.maxPoint,n.maxPoint));return n}};z.empty=new z([],[],null,-1);function jt(e){return e[e.length-1]}function Mt(e){if(e.length>1)for(let t=e[0],n=1;n<e.length;n++){let r=e[n];if(kt(t,r)>0)return e.slice().sort(kt);t=r}return e}z.empty.nextLayer=z.empty;var Nt=class e{finishChunk(e){this.chunks.push(new At(this.from,this.to,this.value,this.maxPoint)),this.chunkPos.push(this.chunkStart),this.chunkStart=-1,this.setMaxPoint=Math.max(this.setMaxPoint,this.maxPoint),this.maxPoint=-1,e&&(this.from=[],this.to=[],this.value=[])}constructor(){this.chunks=[],this.chunkPos=[],this.chunkStart=-1,this.last=null,this.lastFrom=-1e9,this.lastTo=-1e9,this.from=[],this.to=[],this.value=[],this.maxPoint=-1,this.setMaxPoint=-1,this.nextLayer=null}add(e,t,n){this.addRange(e,t,n,!0)}addRange(t,n,r,i){this.addInner(t,n,r,i)||(this.nextLayer||=new e).addRange(t,n,r,i)}addInner(e,t,n,r){let i=e-this.lastTo||n.startSide-this.last.endSide;if(r&&i<=0&&(e-this.lastFrom||n.startSide-this.last.startSide)<0)throw Error("Ranges must be added sorted by `from` position and `startSide`");return i<0?!1:(this.from.length==250&&this.finishChunk(!0),this.chunkStart<0&&(this.chunkStart=e),this.from.push(e-this.chunkStart),this.to.push(t-this.chunkStart),this.last=n,this.lastFrom=e,this.lastTo=t,this.value.push(n),n.point&&(this.maxPoint=Math.max(this.maxPoint,t-e)),!0)}addChunk(e,t){if((e-this.lastTo||t.value[0].startSide-this.last.endSide)<0)return!1;this.from.length&&this.finishChunk(!0),this.setMaxPoint=Math.max(this.setMaxPoint,t.maxPoint),this.chunks.push(t),this.chunkPos.push(e);let n=t.value.length-1;return this.last=t.value[n],this.lastFrom=t.from[n]+e,this.lastTo=t.to[n]+e,!0}finish(){return this.finishInner(z.empty)}finishInner(e){if(this.from.length&&this.finishChunk(!1),this.chunks.length==0)return e;let t=z.create(this.chunkPos,this.chunks,this.nextLayer?this.nextLayer.finishInner(e):e,this.setMaxPoint);return this.from=null,t}};function Pt(e,t,n){let r=new Map;for(let t of e)for(let e=0;e<t.chunk.length;e++)t.chunk[e].maxPoint<=0&&r.set(t.chunk[e],t.chunkPos[e]);let i=new Set;for(let e of t)for(let t=0;t<e.chunk.length;t++){let a=r.get(e.chunk[t]);a!=null&&(n?n.mapPos(a):a)==e.chunkPos[t]&&!n?.touchesRange(a,a+e.chunk[t].length)&&i.add(e.chunk[t])}return i}var Ft=class{constructor(e,t,n,r=0){this.layer=e,this.skip=t,this.minPoint=n,this.rank=r}get startSide(){return this.value?this.value.startSide:0}get endSide(){return this.value?this.value.endSide:0}goto(e,t=-1e9){return this.chunkIndex=this.rangeIndex=0,this.gotoInner(e,t,!1),this}gotoInner(e,t,n){for(;this.chunkIndex<this.layer.chunk.length;){let t=this.layer.chunk[this.chunkIndex];if(!(this.skip&&this.skip.has(t)||this.layer.chunkEnd(this.chunkIndex)<e||t.maxPoint<this.minPoint))break;this.chunkIndex++,n=!1}if(this.chunkIndex<this.layer.chunk.length){let r=this.layer.chunk[this.chunkIndex].findIndex(e-this.layer.chunkPos[this.chunkIndex],t,!0);(!n||this.rangeIndex<r)&&this.setRangeIndex(r)}this.next()}forward(e,t){(this.to-e||this.endSide-t)<0&&this.gotoInner(e,t,!0)}next(){for(;;)if(this.chunkIndex==this.layer.chunk.length){this.from=this.to=1e9,this.value=null;break}else{let e=this.layer.chunkPos[this.chunkIndex],t=this.layer.chunk[this.chunkIndex],n=e+t.from[this.rangeIndex];if(this.from=n,this.to=e+t.to[this.rangeIndex],this.value=t.value[this.rangeIndex],this.setRangeIndex(this.rangeIndex+1),this.minPoint<0||this.value.point&&this.to-this.from>=this.minPoint)break}}setRangeIndex(e){if(e==this.layer.chunk[this.chunkIndex].value.length){if(this.chunkIndex++,this.skip)for(;this.chunkIndex<this.layer.chunk.length&&this.skip.has(this.layer.chunk[this.chunkIndex]);)this.chunkIndex++;this.rangeIndex=0}else this.rangeIndex=e}nextChunk(){this.chunkIndex++,this.rangeIndex=0,this.next()}compare(e){return this.from-e.from||this.startSide-e.startSide||this.rank-e.rank||this.to-e.to||this.endSide-e.endSide}},It=class e{constructor(e){this.heap=e}static from(t,n=null,r=-1){let i=[];for(let e=0;e<t.length;e++)for(let a=t[e];!a.isEmpty;a=a.nextLayer)a.maxPoint>=r&&i.push(new Ft(a,n,r,e));return i.length==1?i[0]:new e(i)}get startSide(){return this.value?this.value.startSide:0}goto(e,t=-1e9){for(let n of this.heap)n.goto(e,t);for(let e=this.heap.length>>1;e>=0;e--)Lt(this.heap,e);return this.next(),this}forward(e,t){for(let n of this.heap)n.forward(e,t);for(let e=this.heap.length>>1;e>=0;e--)Lt(this.heap,e);(this.to-e||this.value.endSide-t)<0&&this.next()}next(){if(this.heap.length==0)this.from=this.to=1e9,this.value=null,this.rank=-1;else{let e=this.heap[0];this.from=e.from,this.to=e.to,this.value=e.value,this.rank=e.rank,e.value&&e.next(),Lt(this.heap,0)}}};function Lt(e,t){for(let n=e[t];;){let r=(t<<1)+1;if(r>=e.length)break;let i=e[r];if(r+1<e.length&&i.compare(e[r+1])>=0&&(i=e[r+1],r++),n.compare(i)<0)break;e[r]=n,e[t]=i,t=r}}var Rt=class{constructor(e,t,n){this.minPoint=n,this.active=[],this.activeTo=[],this.activeRank=[],this.minActive=-1,this.point=null,this.pointFrom=0,this.pointRank=0,this.to=-1e9,this.endSide=0,this.openStart=-1,this.cursor=It.from(e,t,n)}goto(e,t=-1e9){return this.cursor.goto(e,t),this.active.length=this.activeTo.length=this.activeRank.length=0,this.minActive=-1,this.to=e,this.endSide=t,this.openStart=-1,this.next(),this}forward(e,t){for(;this.minActive>-1&&(this.activeTo[this.minActive]-e||this.active[this.minActive].endSide-t)<0;)this.removeActive(this.minActive);this.cursor.forward(e,t)}removeActive(e){Vt(this.active,e),Vt(this.activeTo,e),Vt(this.activeRank,e),this.minActive=Ut(this.active,this.activeTo)}addActive(e){let t=0,{value:n,to:r,rank:i}=this.cursor;for(;t<this.activeRank.length&&(i-this.activeRank[t]||r-this.activeTo[t])>0;)t++;Ht(this.active,t,n),Ht(this.activeTo,t,r),Ht(this.activeRank,t,i),e&&Ht(e,t,this.cursor.from),this.minActive=Ut(this.active,this.activeTo)}next(){let e=this.to,t=this.point;this.point=null;let n=this.openStart<0?[]:null;for(;;){let r=this.minActive;if(r>-1&&(this.activeTo[r]-this.cursor.from||this.active[r].endSide-this.cursor.startSide)<0){if(this.activeTo[r]>e){this.to=this.activeTo[r],this.endSide=this.active[r].endSide;break}this.removeActive(r),n&&Vt(n,r)}else if(!this.cursor.value){this.to=this.endSide=1e9;break}else if(this.cursor.from>e){this.to=this.cursor.from,this.endSide=this.cursor.startSide;break}else{let e=this.cursor.value;if(!e.point)this.addActive(n),this.cursor.next();else if(t&&this.cursor.to==this.to&&this.cursor.from<this.cursor.to)this.cursor.next();else{this.point=e,this.pointFrom=this.cursor.from,this.pointRank=this.cursor.rank,this.to=this.cursor.to,this.endSide=e.endSide,this.cursor.next(),this.forward(this.to,this.endSide);break}}}if(n){this.openStart=0;for(let t=n.length-1;t>=0&&n[t]<e;t--)this.openStart++}}activeForPoint(e){if(!this.active.length)return this.active;let t=[];for(let n=this.active.length-1;n>=0&&!(this.activeRank[n]<this.pointRank);n--)(this.activeTo[n]>e||this.activeTo[n]==e&&this.active[n].endSide>=this.point.endSide)&&t.push(this.active[n]);return t.reverse()}openEnd(e){let t=0;for(let n=this.activeTo.length-1;n>=0&&this.activeTo[n]>e;n--)t++;return t}};function zt(e,t,n,r,i,a){e.goto(t),n.goto(r);let o=r+i,s=r,c=r-t,l=!!a.boundChange;for(let t=!1;;){let r=e.to+c-n.to,i=r||e.endSide-n.endSide,u=i<0?e.to+c:n.to,d=Math.min(u,o);if(e.point||n.point?(e.point&&n.point&&Dt(e.point,n.point)&&Bt(e.activeForPoint(e.to),n.activeForPoint(n.to))||a.comparePoint(s,d,e.point,n.point),t=!1):(t&&=(a.boundChange(s),!1),d>s&&!Bt(e.active,n.active)&&a.compareRange(s,d,e.active,n.active),l&&d<o&&(r||e.openEnd(u)!=n.openEnd(u))&&(t=!0)),u>o)break;s=u,i<=0&&e.next(),i>=0&&n.next()}}function Bt(e,t){if(e.length!=t.length)return!1;for(let n=0;n<e.length;n++)if(e[n]!=t[n]&&!Dt(e[n],t[n]))return!1;return!0}function Vt(e,t){for(let n=t,r=e.length-1;n<r;n++)e[n]=e[n+1];e.pop()}function Ht(e,t,n){for(let n=e.length-1;n>=t;n--)e[n+1]=e[n];e[t]=n}function Ut(e,t){let n=-1,r=1e9;for(let i=0;i<t.length;i++)(t[i]-r||e[i].endSide-e[n].endSide)<0&&(n=i,r=t[i]);return n}function Wt(e,t,n=e.length){let r=0;for(let i=0;i<n&&i<e.length;)e.charCodeAt(i)==9?(r+=t-r%t,i++):(r++,i=Se(e,i));return r}function Gt(e,t,n,r){for(let r=0,i=0;;){if(i>=t)return r;if(r==e.length)break;i+=e.charCodeAt(r)==9?n-i%n:1,r=Se(e,r)}return r===!0?-1:e.length}for(var Kt=`ͼ`,qt=typeof Symbol>`u`?`__ͼ`:Symbol.for(Kt),Jt=typeof Symbol>`u`?`__styleSet`+Math.floor(Math.random()*1e8):Symbol(`styleSet`),Yt=typeof globalThis<`u`?globalThis:typeof window<`u`?window:{},Xt=class{constructor(e,t){this.rules=[];let{finish:n}=t||{};function r(e){return/^@/.test(e)?[e]:e.split(/,\s*/)}function i(e,t,a,o){let s=[],c=/^@(\w+)\b/.exec(e[0]),l=c&&c[1]==`keyframes`;if(c&&t==null)return a.push(e[0]+`;`);for(let n in t){let o=t[n];if(/&/.test(n))i(n.split(/,\s*/).map(t=>e.map(e=>t.replace(/&/,e))).reduce((e,t)=>e.concat(t)),o,a);else if(o&&typeof o==`object`){if(!c)throw RangeError(`The value of a property (`+n+`) should be a primitive value.`);i(r(n),o,s,l)}else o!=null&&s.push(n.replace(/_.*/,``).replace(/[A-Z]/g,e=>`-`+e.toLowerCase())+`: `+o+`;`)}(s.length||l)&&a.push((n&&!c&&!o?e.map(n):e).join(`, `)+` {`+s.join(` `)+`}`)}for(let t in e)i(r(t),e[t],this.rules)}getRules(){return this.rules.join(`
`)}static newName(){let e=Yt[qt]||1;return Yt[qt]=e+1,Kt+e.toString(36)}static mount(e,t,n){let r=e[Jt],i=n&&n.nonce;r?i&&r.setNonce(i):r=new Qt(e,i),r.mount(Array.isArray(t)?t:[t],e)}},Zt=new Map,Qt=class{constructor(e,t){let n=e.ownerDocument||e,r=n.defaultView;if(!e.head&&e.adoptedStyleSheets&&r.CSSStyleSheet){let t=Zt.get(n);if(t)return e[Jt]=t;this.sheet=new r.CSSStyleSheet,Zt.set(n,this)}else this.styleTag=n.createElement(`style`),t&&this.styleTag.setAttribute(`nonce`,t);this.modules=[],e[Jt]=this}mount(e,t){let n=this.sheet,r=0,i=0,a=!1;for(let t=0;t<e.length;t++){let o=e[t],s=this.modules.indexOf(o);if(s<i&&s>-1&&(this.modules.splice(s,1),a=!0,i--,s=-1),s==-1){if(this.modules.splice(i++,0,o),a=!0,n)for(let e=0;e<o.rules.length;e++)n.insertRule(o.rules[e],r++)}else{for(;i<s;)r+=this.modules[i++].rules.length;r+=o.rules.length,i++}}if(n)t.adoptedStyleSheets.indexOf(this.sheet)<0&&(t.adoptedStyleSheets=[this.sheet,...t.adoptedStyleSheets]);else{if(a){let e=``;for(let t=0;t<this.modules.length;t++)e+=this.modules[t].getRules()+`
`;this.styleTag.textContent=e}let e=t.head||t;this.styleTag.parentNode!=e&&e.insertBefore(this.styleTag,e.firstChild)}}setNonce(e){this.styleTag&&this.styleTag.getAttribute(`nonce`)!=e&&this.styleTag.setAttribute(`nonce`,e)}},$t={8:`Backspace`,9:`Tab`,10:`Enter`,12:`NumLock`,13:`Enter`,16:`Shift`,17:`Control`,18:`Alt`,20:`CapsLock`,27:`Escape`,32:` `,33:`PageUp`,34:`PageDown`,35:`End`,36:`Home`,37:`ArrowLeft`,38:`ArrowUp`,39:`ArrowRight`,40:`ArrowDown`,44:`PrintScreen`,45:`Insert`,46:`Delete`,59:`;`,61:`=`,91:`Meta`,92:`Meta`,106:`*`,107:`+`,108:`,`,109:`-`,110:`.`,111:`/`,144:`NumLock`,145:`ScrollLock`,160:`Shift`,161:`Shift`,162:`Control`,163:`Control`,164:`Alt`,165:`Alt`,173:`-`,186:`;`,187:`=`,188:`,`,189:`-`,190:`.`,191:`/`,192:"`",219:`[`,220:`\\`,221:`]`,222:`'`},en={48:`)`,49:`!`,50:`@`,51:`#`,52:`$`,53:`%`,54:`^`,55:`&`,56:`*`,57:`(`,59:`:`,61:`+`,173:`_`,186:`:`,187:`+`,188:`<`,189:`_`,190:`>`,191:`?`,192:`~`,219:`{`,220:`|`,221:`}`,222:`"`},tn=typeof navigator<`u`&&/Mac/.test(navigator.platform),nn=typeof navigator<`u`&&/MSIE \d|Trident\/(?:[7-9]|\d{2,})\..*rv:(\d+)/.exec(navigator.userAgent),rn=0;rn<10;rn++)$t[48+rn]=$t[96+rn]=String(rn);for(var rn=1;rn<=24;rn++)$t[rn+111]=`F`+rn;for(var rn=65;rn<=90;rn++)$t[rn]=String.fromCharCode(rn+32),en[rn]=String.fromCharCode(rn);for(var an in $t)en.hasOwnProperty(an)||(en[an]=$t[an]);function on(e){var t=!(tn&&e.metaKey&&e.shiftKey&&!e.ctrlKey&&!e.altKey||nn&&e.shiftKey&&e.key&&e.key.length==1||e.key==`Unidentified`)&&e.key||(e.shiftKey?en:$t)[e.keyCode]||e.key||`Unidentified`;return t==`Esc`&&(t=`Escape`),t==`Del`&&(t=`Delete`),t==`Left`&&(t=`ArrowLeft`),t==`Up`&&(t=`ArrowUp`),t==`Right`&&(t=`ArrowRight`),t==`Down`&&(t=`ArrowDown`),t}function B(){var e=arguments[0];typeof e==`string`&&(e=document.createElement(e));var t=1,n=arguments[1];if(n&&typeof n==`object`&&n.nodeType==null&&!Array.isArray(n)){for(var r in n)if(Object.prototype.hasOwnProperty.call(n,r)){var i=n[r];typeof i==`string`?e.setAttribute(r,i):i!=null&&(e[r]=i)}t++}for(;t<arguments.length;t++)sn(e,arguments[t]);return e}function sn(e,t){if(typeof t==`string`)e.appendChild(document.createTextNode(t));else if(t!=null){if(t.nodeType!=null)e.appendChild(t);else if(Array.isArray(t))for(var n=0;n<t.length;n++)sn(e,t[n]);else throw RangeError(`Unsupported child node: `+t)}}var cn=typeof navigator<`u`?navigator:{userAgent:``,vendor:``,platform:``},ln=typeof document<`u`?document:{documentElement:{style:{}}},un=/Edge\/(\d+)/.exec(cn.userAgent),dn=/MSIE \d/.test(cn.userAgent),fn=/Trident\/(?:[7-9]|\d{2,})\..*rv:(\d+)/.exec(cn.userAgent),pn=!!(dn||fn||un),mn=!pn&&/gecko\/(\d+)/i.test(cn.userAgent),hn=!pn&&/Chrome\/(\d+)/.exec(cn.userAgent),gn=`webkitFontSmoothing`in ln.documentElement.style,_n=!pn&&/Apple Computer/.test(cn.vendor),vn=_n&&(/Mobile\/\w+/.test(cn.userAgent)||cn.maxTouchPoints>2),V={mac:vn||/Mac/.test(cn.platform),windows:/Win/.test(cn.platform),linux:/Linux|X11/.test(cn.platform),ie:pn,ie_version:dn?ln.documentMode||6:fn?+fn[1]:un?+un[1]:0,gecko:mn,gecko_version:mn?+(/Firefox\/(\d+)/.exec(cn.userAgent)||[0,0])[1]:0,chrome:!!hn,chrome_version:hn?+hn[1]:0,ios:vn,android:/Android\b/.test(cn.userAgent),webkit:gn,webkit_version:gn?+(/\bAppleWebKit\/(\d+)/.exec(cn.userAgent)||[0,0])[1]:0,safari:_n,safari_version:_n?+(/\bVersion\/(\d+(\.\d+)?)/.exec(cn.userAgent)||[0,0])[1]:0,tabSize:ln.documentElement.style.tabSize==null?`-moz-tab-size`:`tab-size`};function yn(e,t){for(let n in e)n==`class`&&t.class?t.class+=` `+e.class:n==`style`&&t.style?t.style+=`;`+e.style:t[n]=e[n];return t}var bn=Object.create(null);function xn(e,t,n){if(e==t)return!0;e||=bn,t||=bn;let r=Object.keys(e),i=Object.keys(t);if(+r.length!=+i.length)return!1;for(let a of r)if(a!=n&&(i.indexOf(a)==-1||e[a]!==t[a]))return!1;return!0}function Sn(e,t){for(let n=e.attributes.length-1;n>=0;n--){let r=e.attributes[n].name;t[r]??e.removeAttribute(r)}for(let n in t){let r=t[n];n==`style`?e.style.cssText=r:e.getAttribute(n)!=r&&e.setAttribute(n,r)}}function Cn(e,t,n){let r=!1;if(t)for(let i in t)n&&i in n||(r=!0,i==`style`?e.style.cssText=``:e.removeAttribute(i));if(n)for(let i in n)t&&t[i]==n[i]||(r=!0,i==`style`?e.style.cssText=n[i]:e.setAttribute(i,n[i]));return r}function wn(e){let t=Object.create(null);for(let n=0;n<e.attributes.length;n++){let r=e.attributes[n];t[r.name]=r.value}return t}var Tn=class{eq(e){return!1}updateDOM(e,t,n){return!1}compare(e){return this==e||this.constructor==e.constructor&&this.eq(e)}get estimatedHeight(){return-1}get lineBreaks(){return 0}ignoreEvent(e){return!0}coordsAt(e,t,n){return null}get isHidden(){return!1}get editable(){return!1}destroy(e){}},En=(function(e){return e[e.Text=0]=`Text`,e[e.WidgetBefore=1]=`WidgetBefore`,e[e.WidgetAfter=2]=`WidgetAfter`,e[e.WidgetRange=3]=`WidgetRange`,e})(En||={}),H=class extends Et{constructor(e,t,n,r){super(),this.startSide=e,this.endSide=t,this.widget=n,this.spec=r}get heightRelevant(){return!1}static mark(e){return new Dn(e)}static widget(e){let t=Math.max(-1e4,Math.min(1e4,e.side||0)),n=!!e.block;return t+=n&&!e.inlineOrder?t>0?3e8:-4e8:t>0?1e8:-1e8,new kn(e,t,t,n,e.widget||null,!1)}static replace(e){let t=!!e.block,n,r;if(e.isBlockGap)n=-5e8,r=4e8;else{let{start:i,end:a}=An(e,t);n=(i?t?-3e8:-1:5e8)-1,r=(a?t?2e8:1:-6e8)+1}return new kn(e,n,r,t,e.widget||null,!0)}static line(e){return new On(e)}static set(e,t=!1){return z.of(e,t)}hasHeight(){return this.widget?this.widget.estimatedHeight>-1:!1}};H.none=z.empty;var Dn=class e extends H{constructor(e){let{start:t,end:n}=An(e);super(t?-1:5e8,n?1:-6e8,null,e),this.tagName=e.tagName||`span`,this.attrs=e.class&&e.attributes?yn(e.attributes,{class:e.class}):e.class?{class:e.class}:e.attributes||bn}eq(t){return this==t||t instanceof e&&this.tagName==t.tagName&&xn(this.attrs,t.attrs)}range(e,t=e){if(e>=t)throw RangeError(`Mark decorations may not be empty`);return super.range(e,t)}};Dn.prototype.point=!1;var On=class e extends H{constructor(e){super(-2e8,-2e8,null,e)}eq(t){return t instanceof e&&this.spec.class==t.spec.class&&xn(this.spec.attributes,t.spec.attributes)}range(e,t=e){if(t!=e)throw RangeError(`Line decoration ranges must be zero-length`);return super.range(e,t)}};On.prototype.mapMode=N.TrackBefore,On.prototype.point=!0;var kn=class e extends H{constructor(e,t,n,r,i,a){super(t,n,i,e),this.block=r,this.isReplace=a,this.mapMode=r?t<=0?N.TrackBefore:N.TrackAfter:N.TrackDel}get type(){return this.startSide==this.endSide?this.startSide<=0?En.WidgetBefore:En.WidgetAfter:En.WidgetRange}get heightRelevant(){return this.block||!!this.widget&&(this.widget.estimatedHeight>=5||this.widget.lineBreaks>0)}eq(t){return t instanceof e&&jn(this.widget,t.widget)&&this.block==t.block&&this.startSide==t.startSide&&this.endSide==t.endSide}range(e,t=e){if(this.isReplace&&(e>t||e==t&&this.startSide>0&&this.endSide<=0))throw RangeError(`Invalid range for replacement decoration`);if(!this.isReplace&&t!=e)throw RangeError(`Widget decorations can only have zero-length ranges`);return super.range(e,t)}};kn.prototype.point=!0;function An(e,t=!1){let{inclusiveStart:n,inclusiveEnd:r}=e;return n??=e.inclusive,r??=e.inclusive,{start:n??t,end:r??t}}function jn(e,t){return e==t||!!(e&&t&&e.compare(t))}function Mn(e,t,n,r=0){let i=n.length-1;i>=0&&n[i]+r>=e?n[i]=Math.max(n[i],t):n.push(e,t)}var Nn=class e extends Et{constructor(e,t,n){super(),this.tagName=e,this.attributes=t,this.rank=n}eq(t){return t==this||t instanceof e&&this.tagName==t.tagName&&xn(this.attributes,t.attributes)}static create(t){return new e(t.tagName,t.attributes||bn,t.rank==null?50:Math.max(0,Math.min(t.rank,100)))}static set(e,t=!1){return z.of(e,t)}};Nn.prototype.startSide=Nn.prototype.endSide=-1;var Pn=e=>e.nodeType==1,Fn=e=>e.nodeType==3;function In(e){let t;return t=e.nodeType==11?e.getSelection?e:e.ownerDocument:e,t.getSelection()}function Ln(e,t){return t?e==t||e.contains(t.nodeType==1?t:t.parentNode):!1}function Rn(e,t){if(!t.anchorNode)return!1;try{return Ln(e,t.anchorNode)}catch{return!1}}function zn(e){return Fn(e)?rr(e,0,e.nodeValue.length).getClientRects():Pn(e)?e.getClientRects():[]}function Bn(e,t,n,r){return n?Un(e,t,n,r,-1)||Un(e,t,n,r,1):!1}function Vn(e){for(var t=0;;t++)if(e=e.previousSibling,!e)return t}function Hn(e){return Pn(e)&&/^(DIV|P|LI|UL|OL|BLOCKQUOTE|DD|DT|H\d|SECTION|PRE)$/.test(e.nodeName)}function Un(e,t,n,r,i){for(;;){if(e==n&&t==r)return!0;if(t==(i<0?0:Wn(e))){if(e.nodeName==`DIV`)return!1;let n=e.parentNode;if(!n||!Pn(n))return!1;t=Vn(e)+(i<0?0:1),e=n}else if(Pn(e)){if(e=e.childNodes[t+(i<0?-1:0)],Pn(e)&&(e.nodeName==`IMG`||e.nodeName==`BR`||e.contentEditable==`false`))return!1;t=i<0?Wn(e):0}else return!1}}function Wn(e){return Fn(e)?e.nodeValue.length:e.childNodes.length}function Gn(e,t){let{left:n,right:r}=e;if(n==r)return e;let i=t?n:r;return{left:i,right:i,top:e.top,bottom:e.bottom}}function Kn(e,t){let{left:n,right:r,top:i,bottom:a}=e;for(let e of t)e.left!=null&&(n=Math.max(n,e.left)),e.right!=null&&(r=Math.min(r,e.right)),e.top!=null&&(i=Math.max(i,e.top)),e.bottom!=null&&(a=Math.min(a,e.bottom));return{left:n,right:r,top:i,bottom:a}}function qn(e){let t=e.visualViewport;return t?{left:0,right:t.width,top:0,bottom:t.height}:{left:0,right:e.innerWidth,top:0,bottom:e.innerHeight}}function Jn(e,t){let n=t.width/e.offsetWidth,r=t.height/e.offsetHeight;return(n>.995&&n<1.005||!isFinite(n)||Math.abs(t.width-e.offsetWidth)<1)&&(n=1),(r>.995&&r<1.005||!isFinite(r)||Math.abs(t.height-e.offsetHeight)<1)&&(r=1),{scaleX:n,scaleY:r}}function Yn(e,t,n,r,i,a,o,s,c){let l=e.ownerDocument,u=l.defaultView||window;for(let d=e,f=!1;d&&!f;)if(Pn(d)){let e,p=d==l.body,m=1,h=1,g=!0,_=!0;if(p)e=qn(u);else{let t=getComputedStyle(d);if(/^(fixed|sticky)$/.test(t.position)&&(f=!0),(d.scrollHeight<=d.clientHeight||!/auto|scroll/.test(t.overflowY))&&(_=!1),(d.scrollWidth<=d.clientWidth||!/auto|scroll/.test(t.overflowX))&&(g=!1),!g&&!_){d=d.assignedSlot||d.parentNode;continue}let n=d.getBoundingClientRect();({scaleX:m,scaleY:h}=Jn(d,n)),e={left:n.left,right:n.left+d.clientWidth*m,top:n.top,bottom:n.top+d.clientHeight*h}}let v=Kn(e,n),y=0,b=0;if(_){if(a==`nearest`)t.top<v.top+s?(b=t.top-(v.top+s),r>0&&t.bottom>v.bottom+b&&(b=t.bottom-v.bottom+s)):t.bottom>v.bottom-s&&(b=t.bottom-v.bottom+s,r<0&&t.top-b<v.top&&(b=t.top-(v.top+s)));else{let e=t.bottom-t.top,n=v.bottom-v.top;b=(a==`center`&&e<=n?t.top+e/2-n/2:a==`start`||a==`center`&&r<0?t.top-s:t.bottom-n+s)-v.top}}if(g&&(i==`nearest`?t.left<v.left+o?(y=t.left-(v.left+o),r>0&&t.right>v.right+y&&(y=t.right-v.right+o)):t.right>v.right-o&&(y=t.right-v.right+o,r<0&&t.left<v.left+y&&(y=t.left-(v.left+o))):y=(i==`center`?t.left+(t.right-t.left)/2-(v.right-v.left)/2:i==`start`==c?t.left-o:t.right-(v.right-v.left)+o)-v.left),y||b){if(p)u.scrollBy(y,b);else{let e=0,n=0;if(b){let e=d.scrollTop;d.scrollTop+=b/h,n=(d.scrollTop-e)*h}if(y){let t=d.scrollLeft;d.scrollLeft+=y/m,e=(d.scrollLeft-t)*m}t={left:t.left-e,top:t.top-n,right:t.right-e,bottom:t.bottom-n},e&&Math.abs(e-y)<1&&(i=`nearest`),n&&Math.abs(n-b)<1&&(a=`nearest`)}}if(p)break;(t.top<e.top||t.bottom>e.bottom||t.left<e.left||t.right>e.right)&&(t={left:Math.max(t.left,e.left),right:Math.min(t.right,e.right),top:Math.max(t.top,e.top),bottom:Math.min(t.bottom,e.bottom)}),n=n.filter(e=>!d.contains(e.elt)),d=d.assignedSlot||d.parentNode}else if(d.nodeType==11)d=d.host;else break}function Xn(e,t=!0){let n=e.ownerDocument,r=null,i=null;for(let a=e.parentNode;a&&!(a==n.body||(!t||r)&&i);)if(Pn(a))!i&&a.scrollHeight>a.clientHeight&&/scroll|auto/.test(getComputedStyle(a).overflowY)&&(i=a),t&&!r&&a.scrollWidth>a.clientWidth&&/scroll|auto/.test(getComputedStyle(a).overflowX)&&(r=a),a=a.assignedSlot||a.parentNode;else if(a.nodeType==11)a=a.host;else break;return{x:r,y:i}}var Zn=class{constructor(){this.anchorNode=null,this.anchorOffset=0,this.focusNode=null,this.focusOffset=0}eq(e){return this.anchorNode==e.anchorNode&&this.anchorOffset==e.anchorOffset&&this.focusNode==e.focusNode&&this.focusOffset==e.focusOffset}setRange(e){let{anchorNode:t,focusNode:n}=e;this.set(t,Math.min(e.anchorOffset,t?Wn(t):0),n,Math.min(e.focusOffset,n?Wn(n):0))}set(e,t,n,r){this.anchorNode=e,this.anchorOffset=t,this.focusNode=n,this.focusOffset=r}};function Qn(e){let t=[];for(let n=e;n;n=n.nodeType==11?n.host:n.parentNode)Pn(n)&&t.push({node:n,left:n.scrollLeft,top:n.scrollTop});return t}function $n(e,t=!0){for(let{node:n,left:r,top:i}of e)t&&n.scrollTop!=i&&(n.scrollTop=i),n.scrollLeft!=r&&(n.scrollLeft=r)}var er=null;V.safari&&V.safari_version>=26&&(er=!1);function tr(e){if(e.setActive)return e.setActive();if(er)return e.focus(er);let t=Qn(e);e.focus(er==null?{get preventScroll(){return er={preventScroll:!0},!0}}:void 0),er||(er=!1,$n(t))}var nr;function rr(e,t,n=t){let r=nr||=document.createRange();return r.setEnd(e,n),r.setStart(e,t),r}function ir(e,t,n,r){let i={key:t,code:t,keyCode:n,which:n,cancelable:!0};r&&({altKey:i.altKey,ctrlKey:i.ctrlKey,shiftKey:i.shiftKey,metaKey:i.metaKey}=r);let a=new KeyboardEvent(`keydown`,i);a.synthetic=!0,e.dispatchEvent(a);let o=new KeyboardEvent(`keyup`,i);return o.synthetic=!0,e.dispatchEvent(o),a.defaultPrevented||o.defaultPrevented}function ar(e){for(;e;){if(e&&(e.nodeType==9||e.nodeType==11&&e.host))return e;e=e.assignedSlot||e.parentNode}return null}function or(e,t){let n=t.focusNode,r=t.focusOffset;if(!n||t.anchorNode!=n||t.anchorOffset!=r)return!1;for(r=Math.min(r,Wn(n));;)if(r){if(!Pn(n))return!1;let e=n.childNodes[r-1];e.contentEditable==`false`?r--:(n=e,r=Wn(n))}else if(n==e)return!0;else r=Vn(n),n=n.parentNode}function sr(e){return e instanceof Window?e.pageYOffset>Math.max(0,e.document.documentElement.scrollHeight-e.innerHeight-4):e.scrollTop>Math.max(1,e.scrollHeight-e.clientHeight-4)}function cr(e,t){for(let n=e,r=t;;)if(Fn(n)&&r>0)return{node:n,offset:r};else if(Pn(n)&&r>0){if(n.contentEditable==`false`)return null;n=n.childNodes[r-1],r=Wn(n)}else if(n.parentNode&&!Hn(n))r=Vn(n),n=n.parentNode;else return null}function lr(e,t){for(let n=e,r=t;;)if(Fn(n)&&r<n.nodeValue.length)return{node:n,offset:r};else if(Pn(n)&&r<n.childNodes.length){if(n.contentEditable==`false`)return null;n=n.childNodes[r],r=0}else if(n.parentNode&&!Hn(n))r=Vn(n)+1,n=n.parentNode;else return null}var ur=class e{constructor(e,t,n=!0){this.node=e,this.offset=t,this.precise=n}static before(t,n){return new e(t.parentNode,Vn(t),n)}static after(t,n){return new e(t.parentNode,Vn(t)+1,n)}},U=(function(e){return e[e.LTR=0]=`LTR`,e[e.RTL=1]=`RTL`,e})(U||={}),dr=U.LTR,fr=U.RTL;function pr(e){let t=[];for(let n=0;n<e.length;n++)t.push(1<<e[n]);return t}var mr=pr(`88888888888888888888888888888888888666888888787833333333337888888000000000000000000000000008888880000000000000000000000000088888888888888888888888888888888888887866668888088888663380888308888800000000000000000000000800000000000000000000000000000008`),hr=pr(`4444448826627288999999999992222222222222222222222222222222222222222222222229999999999999999999994444444444644222822222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222222999999949999999229989999223333333333`),gr=Object.create(null),_r=[];for(let e of[`()`,`[]`,`{}`]){let t=e.charCodeAt(0),n=e.charCodeAt(1);gr[t]=n,gr[n]=-t}function vr(e){return e<=247?mr[e]:1424<=e&&e<=1524?2:1536<=e&&e<=1785?hr[e-1536]:1774<=e&&e<=2220?4:8192<=e&&e<=8204?256:64336<=e&&e<=65023?4:1}var yr=/[\u0590-\u05f4\u0600-\u06ff\u0700-\u08ac\ufb50-\ufdff]/,br=class{get dir(){return this.level%2?fr:dr}constructor(e,t,n){this.from=e,this.to=t,this.level=n}side(e,t){return this.dir==t==e?this.to:this.from}forward(e,t){return e==(this.dir==t)}static find(e,t,n,r){let i=-1;for(let a=0;a<e.length;a++){let o=e[a];if(o.from<=t&&o.to>=t){if(o.level==n)return a;(i<0||(r==0?e[i].level>o.level:r<0?o.from<t:o.to>t))&&(i=a)}}if(i<0)throw RangeError(`Index out of range`);return i}};function xr(e,t){if(e.length!=t.length)return!1;for(let n=0;n<e.length;n++){let r=e[n],i=t[n];if(r.from!=i.from||r.to!=i.to||r.direction!=i.direction||!xr(r.inner,i.inner))return!1}return!0}var W=[];function Sr(e,t,n,r,i){for(let a=0;a<=r.length;a++){let o=a?r[a-1].to:t,s=a<r.length?r[a].from:n,c=a?256:i;for(let t=o,n=c,r=c;t<s;t++){let i=vr(e.charCodeAt(t));i==512?i=n:i==8&&r==4&&(i=16),W[t]=i==4?2:i,i&7&&(r=i),n=i}for(let e=o,t=c,r=c;e<s;e++){let i=W[e];if(i==128)e<s-1&&t==W[e+1]&&t&24?i=W[e]=t:W[e]=256;else if(i==64){let i=e+1;for(;i<s&&W[i]==64;)i++;let a=e&&t==8||i<n&&W[i]==8?r==1?1:8:256;for(let t=e;t<i;t++)W[t]=a;e=i-1}else i==8&&r==1&&(W[e]=1);t=i,i&7&&(r=i)}}}function Cr(e,t,n,r,i){let a=i==1?2:1;for(let o=0,s=0,c=0;o<=r.length;o++){let l=o?r[o-1].to:t,u=o<r.length?r[o].from:n;for(let t=l,n,r,o;t<u;t++)if(r=gr[n=e.charCodeAt(t)]){if(r<0){for(let e=s-3;e>=0;e-=3)if(_r[e+1]==-r){let n=_r[e+2],r=n&2?i:n&4?n&1?a:i:0;r&&(W[t]=W[_r[e]]=r),s=e;break}}else if(_r.length==189)break;else _r[s++]=t,_r[s++]=n,_r[s++]=c}else if((o=W[t])==2||o==1){let e=o==i;c=+!e;for(let t=s-3;t>=0;t-=3){let n=_r[t+2];if(n&2)break;if(e)_r[t+2]|=2;else{if(n&4)break;_r[t+2]|=4}}}}}function wr(e,t,n,r){for(let i=0,a=r;i<=n.length;i++){let o=i?n[i-1].to:e,s=i<n.length?n[i].from:t;for(let c=o;c<s;){let o=W[c];if(o==256){let o=c+1;for(;;)if(o==s){if(i==n.length)break;o=n[i++].to,s=i<n.length?n[i].from:t}else if(W[o]==256)o++;else break;let l=a==1,u=l==((o<t?W[o]:r)==1)?l?1:2:r;for(let t=o,r=i,a=r?n[r-1].to:e;t>c;)t==a&&(t=n[--r].from,a=r?n[r-1].to:e),W[--t]=u;c=o}else a=o,c++}}}function Tr(e,t,n,r,i,a,o){let s=r%2?2:1;if(r%2==i%2)for(let c=t,l=0;c<n;){let t=!0,u=!1;if(l==a.length||c<a[l].from){let e=W[c];e!=s&&(t=!1,u=e==16)}let d=!t&&s==1?[]:null,f=t?r:r+1,p=c;e:for(;;)if(l<a.length&&p==a[l].from){if(u)break;let m=a[l];if(!t)for(let e=m.to,t=l+1;;){if(e==n)break e;if(t<a.length&&a[t].from==e)e=a[t++].to;else if(W[e]==s)break e;else break}l++,d?d.push(m):(m.from>c&&o.push(new br(c,m.from,f)),Er(e,m.direction==dr==!(f%2)?r:r+1,i,m.inner,m.from,m.to,o),c=m.to),p=m.to}else if(p==n||(t?W[p]!=s:W[p]==s))break;else p++;d?Tr(e,c,p,r+1,i,d,o):c<p&&o.push(new br(c,p,f)),c=p}else for(let c=n,l=a.length;c>t;){let n=!0,u=!1;if(!l||c>a[l-1].to){let e=W[c-1];e!=s&&(n=!1,u=e==16)}let d=!n&&s==1?[]:null,f=n?r:r+1,p=c;e:for(;;)if(l&&p==a[l-1].to){if(u)break;let m=a[--l];if(!n)for(let e=m.from,n=l;;){if(e==t)break e;if(n&&a[n-1].to==e)e=a[--n].from;else if(W[e-1]==s)break e;else break}d?d.push(m):(m.to<c&&o.push(new br(m.to,c,f)),Er(e,m.direction==dr==!(f%2)?r:r+1,i,m.inner,m.from,m.to,o),c=m.from),p=m.from}else if(p==t||(n?W[p-1]!=s:W[p-1]==s))break;else p--;d?Tr(e,p,c,r+1,i,d,o):p<c&&o.push(new br(p,c,f)),c=p}}function Er(e,t,n,r,i,a,o){let s=t%2?2:1;Sr(e,i,a,r,s),Cr(e,i,a,r,s),wr(i,a,r,s),Tr(e,i,a,t,n,r,o)}function Dr(e,t,n){if(!e)return[new br(0,0,+(t==fr))];if(t==dr&&!n.length&&!yr.test(e))return Or(e.length);if(n.length)for(;e.length>W.length;)W[W.length]=256;let r=[],i=t==dr?0:1;return Er(e,i,i,n,0,e.length,r),r}function Or(e){return[new br(0,e,0)]}var kr=``;function Ar(e,t,n,r,i){if(!e.length)return null;let a=r.head-e.from,o;if(r.head==e.from&&r.assoc<0){if(!i)return null;a=t[o=0].side(!1,n)}else if(r.head==e.to&&r.assoc>0){if(i)return null;a=t[o=t.length-1].side(!0,n)}else o=br.find(t,a,r.bidiLevel??-1,r.assoc);let s=t[o],c=s.side(i,n);if(a==c){let e=o+=i?1:-1;if(e<0||e>=t.length)return null;s=t[o=e],a=s.side(!i,n),c=s.side(i,n)}let l=Se(e.text,a,s.forward(i,n));(l<s.from||l>s.to)&&(l=c),kr=e.text.slice(Math.min(a,l),Math.max(a,l));let u=o==(i?t.length-1:0)?null:t[o+(i?1:-1)];if(l==c){if(!u)return i?P.cursor(e.to,1):P.cursor(e.from,-1);if(u.level+ +!i<s.level)return P.cursor(u.side(!i,n)+e.from,u.forward(i,n)?1:-1,u.level)}return P.cursor(l+e.from,s.forward(i,n)?-1:1,s.level)}function jr(e,t,n){for(let r=t;r<n;r++){let t=vr(e.charCodeAt(r));if(t==1)return dr;if(t==2||t==4)return fr}}var Mr=F.define(),Nr=F.define(),Pr=F.define(),Fr=F.define(),Ir=F.define(),Lr=F.define(),Rr=F.define(),zr=F.define(),Br=F.define(),Vr=F.define({combine:e=>e.some(e=>e)}),Hr=F.define({combine:e=>e.some(e=>e)}),Ur=F.define(),Wr=class e{constructor(e,t,n,r,i,a=!1){this.range=e,this.y=t,this.x=n,this.yMargin=r,this.xMargin=i,this.isSnapshot=a}map(t){return t.empty?this:new e(this.range.map(t),this.y,this.x,this.yMargin,this.xMargin,this.isSnapshot)}clip(t){return this.range.to<=t.doc.length?this:new e(P.cursor(t.doc.length),this.y,this.x,this.yMargin,this.xMargin,this.isSnapshot)}},Gr=I.define({map:(e,t)=>e.map(t)}),Kr=I.define();function qr(e,t,n){let r=e.facet(Fr);r.length?r[0](t):window.onerror&&window.onerror(String(t),n,void 0,void 0,t)||(n?console.error(n+`:`,t):console.error(t))}var Jr=F.define({combine:e=>!e.length||e[0]}),Yr=0,Xr=F.define({combine(e){return e.filter((t,n)=>{for(let r=0;r<n;r++)if(e[r].plugin==t.plugin)return!1;return!0})}}),Zr=class e{constructor(e,t,n,r,i){this.id=e,this.create=t,this.domEventHandlers=n,this.domEventObservers=r,this.baseExtensions=i(this),this.extension=this.baseExtensions.concat(Xr.of({plugin:this,arg:void 0}))}of(e){return this.baseExtensions.concat(Xr.of({plugin:this,arg:e}))}static define(t,n){let{eventHandlers:r,eventObservers:i,provide:a,decorations:o}=n||{};return new e(Yr++,t,r,i,e=>{let t=[];return o&&t.push(ti.of(t=>{let n=t.plugin(e);return n?o(n):H.none})),a&&t.push(a(e)),t})}static fromClass(t,n){return e.define((e,n)=>new t(e,n),n)}},Qr=class{constructor(e){this.spec=e,this.mustUpdate=null,this.value=null}get plugin(){return this.spec&&this.spec.plugin}update(e){if(!this.value){if(this.spec)try{this.value=this.spec.plugin.create(e,this.spec.arg)}catch(t){qr(e.state,t,`CodeMirror plugin crashed`),this.deactivate()}}else if(this.mustUpdate){let e=this.mustUpdate;if(this.mustUpdate=null,this.value.update)try{this.value.update(e)}catch(t){if(qr(e.state,t,`CodeMirror plugin crashed`),this.value.destroy)try{this.value.destroy()}catch{}this.deactivate()}}return this}destroy(e){if(this.value?.destroy)try{this.value.destroy()}catch(t){qr(e.state,t,`CodeMirror plugin crashed`)}}deactivate(){this.spec=this.value=null}},$r=F.define(),ei=F.define(),ti=F.define(),ni=F.define(),ri=F.define(),ii=F.define(),ai=F.define();function oi(e,t){let n=e.state.facet(ai);if(!n.length)return n;let r=n.map(t=>t instanceof Function?t(e):t),i=[];return z.spans(r,t.from,t.to,{point(){},span(e,n,r,a){let o=e-t.from,s=n-t.from,c=i;for(let e=r.length-1;e>=0;e--,a--){let t=r[e].spec.bidiIsolate,n;if(a>0&&c.length&&(n=c[c.length-1]).to==o&&n.direction==t)n.to=s,c=n.inner;else{let e={from:o,to:s,direction:t,inner:[]};c.push(e),c=e.inner}}}}),si(t.text,i)}function si(e,t){for(let n of t){if(n.direction==null){for(let t=n.from,r=0;t<n.to;r++){let i=r<n.inner.length?n.inner[r]:null,a=jr(e,t,i?i.from:n.to);if(a!=null){n.direction=a;break}if(!i)break;t=i.to}n.direction??=U.LTR}si(e,n.inner)}return t}var ci=F.define(),li=F.define();function ui(e){let t=[];for(let n of e.state.facet(li)){let r=n(e);r&&t.push(r)}for(let n of e.state.facet(ci)){let r=n(e);if(r){let{win:n}=e,i=0,a=n.innerWidth,o=0,s=n.innerHeight;if(e.viewState.scrollParent){let t=e.viewState.scrollParent.getBoundingClientRect();i=Math.max(t.left,i),a=Math.min(t.right,a),o=Math.max(t.top,o),s=Math.min(t.bottom,s)}let c={elt:e.dom};r.left!=null&&(c.left=i+r.left),r.right!=null&&(c.right=a-r.right),r.top!=null&&(c.top=o+r.top),r.bottom!=null&&(c.bottom=s-r.bottom),t.push(c)}}return t}var di=F.define(),fi=class e{constructor(e,t,n,r){this.fromA=e,this.toA=t,this.fromB=n,this.toB=r}join(t){return new e(Math.min(this.fromA,t.fromA),Math.max(this.toA,t.toA),Math.min(this.fromB,t.fromB),Math.max(this.toB,t.toB))}addToSet(e){let t=e.length,n=this;for(;t>0;t--){let r=e[t-1];if(!(r.fromA>n.toA)){if(r.toA<n.fromA)break;n=n.join(r),e.splice(t-1,1)}}return e.splice(t,0,n),e}static extendWithRanges(t,n){if(n.length==0)return t;let r=[];for(let i=0,a=0,o=0;;){let s=i<t.length?t[i].fromB:1e9,c=a<n.length?n[a]:1e9,l=Math.min(s,c);if(l==1e9)break;let u=l+o,d=l,f=u;for(;;)if(a<n.length&&n[a]<=d){let e=n[a+1];a+=2,d=Math.max(d,e);for(let e=i;e<t.length&&t[e].fromB<=d;e++)o=t[e].toA-t[e].toB;f=Math.max(f,e+o)}else if(i<t.length&&t[i].fromB<=d){let e=t[i++];d=Math.max(d,e.toB),f=Math.max(f,e.toA),o=e.toA-e.toB}else break;r.push(new e(u,f,l,d))}return r}},pi=class e{constructor(e,t,n){this.view=e,this.state=t,this.transactions=n,this.flags=0,this.startState=e.state,this.changes=ke.empty(this.startState.doc.length);for(let e of n)this.changes=this.changes.compose(e.changes);let r=[];this.changes.iterChangedRanges((e,t,n,i)=>r.push(new fi(e,t,n,i))),this.changedRanges=r}static create(t,n,r){return new e(t,n,r)}get viewportChanged(){return(this.flags&4)>0}get viewportMoved(){return(this.flags&8)>0}get heightChanged(){return(this.flags&2)>0}get geometryChanged(){return this.docChanged||(this.flags&18)>0}get focusChanged(){return(this.flags&1)>0}get docChanged(){return!this.changes.empty}get selectionSet(){return this.transactions.some(e=>e.selection)}get empty(){return this.flags==0&&this.transactions.length==0}},mi=[],G=class{constructor(e,t,n=0){this.dom=e,this.length=t,this.flags=n,this.parent=null,e.cmTile=this}get breakAfter(){return this.flags&1}get children(){return mi}isWidget(){return!1}get isHidden(){return!1}isComposite(){return!1}isLine(){return!1}isText(){return!1}isBlock(){return!1}get domAttrs(){return null}sync(e){if(this.flags|=2,this.flags&4){this.flags&=-5;let e=this.domAttrs;e&&Sn(this.dom,e)}}toString(){return this.constructor.name+(this.children.length?`(${this.children})`:``)+(this.breakAfter?`#`:``)}destroy(){this.parent=null}setDOM(e){this.dom=e,e.cmTile=this}get posAtStart(){return this.parent?this.parent.posBefore(this):0}get posAtEnd(){return this.posAtStart+this.length}posBefore(e,t=this.posAtStart){let n=t;for(let t of this.children){if(t==e)return n;n+=t.length+t.breakAfter}throw RangeError(`Invalid child in posBefore`)}posAfter(e){return this.posBefore(e)+e.length}covers(e){return!0}coordsIn(e,t,n){return null}domPosFor(e,t){let n=Vn(this.dom),r=this.length?e>0:t>0;return new ur(this.parent.dom,n+ +!!r,e==0||e==this.length)}markDirty(e){this.flags&=-3,e&&(this.flags|=4),this.parent&&this.parent.flags&2&&this.parent.markDirty(!1)}get overrideDOMText(){return null}get root(){for(let e=this;e;e=e.parent)if(e instanceof _i)return e;return null}static get(e){return e.cmTile}},hi=class extends G{constructor(e){super(e,0),this._children=[]}isComposite(){return!0}get children(){return this._children}get lastChild(){return this.children.length?this.children[this.children.length-1]:null}append(e){this.children.push(e),e.parent=this}sync(e){if(this.flags&2)return;super.sync(e);let t=this.dom,n=null,r,i=e?.node==t?e:null,a=0;for(let o of this.children){if(o.sync(e),a+=o.length+o.breakAfter,r=n?n.nextSibling:t.firstChild,i&&r!=o.dom&&(i.written=!0),o.dom.parentNode==t)for(;r&&r!=o.dom;)r=gi(r);else t.insertBefore(o.dom,r);n=o.dom}for(r=n?n.nextSibling:t.firstChild,i&&r&&(i.written=!0);r;)r=gi(r);this.length=a}};function gi(e){let t=e.nextSibling;return e.parentNode.removeChild(e),t}var _i=class extends hi{constructor(e,t){super(t),this.view=e}owns(e){for(;e;e=e.parent)if(e==this)return!0;return!1}isBlock(){return!0}nearest(e){for(;;){if(!e)return null;let t=G.get(e);if(t&&this.owns(t))return t;e=e.parentNode}}blockTiles(e){for(let t=[],n=this,r=0,i=0;;)if(r==n.children.length){if(!t.length)return;n=n.parent,n.breakAfter&&i++,r=t.pop()}else{let a=n.children[r++];if(a instanceof vi)t.push(r),n=a,r=0;else{let t=i+a.length,n=e(a,i);if(n!==void 0)return n;i=t+a.breakAfter}}}resolveBlock(e,t){let n,r=-1,i,a=-1;if(this.blockTiles((o,s)=>{let c=s+o.length;if(e>=s&&e<=c){if(o.isWidget()&&t>=-1&&t<=1){if(o.flags&32)return!0;o.flags&16&&(n=void 0)}(s<e||e==c&&(t<-1?o.length:o.covers(1)))&&(!n||!o.isWidget()&&n.isWidget())&&(n=o,r=e-s),(c>e||e==s&&(t>1?o.length:o.covers(-1)))&&(!i||!o.isWidget()&&i.isWidget())&&(i=o,a=e-s)}}),!n&&!i)throw Error(`No tile at position `+e);return n&&t<0||!i?{tile:n,offset:r}:{tile:i,offset:a}}},vi=class e extends hi{constructor(e,t){super(e),this.wrapper=t}isBlock(){return!0}covers(e){return this.children.length?e<0?this.children[0].covers(-1):this.lastChild.covers(1):!1}get domAttrs(){return this.wrapper.attributes}static of(t,n){let r=new e(n||document.createElement(t.tagName),t);return n||(r.flags|=4),r}},yi=class e extends hi{constructor(e,t){super(e),this.attrs=t}isLine(){return!0}static start(t,n,r){let i=new e(n||document.createElement(`div`),t);return n&&r||(i.flags|=4),i}get domAttrs(){return this.attrs}resolveInline(e,t,n=!1){let r=null,i=-1,a=null,o=-1;function s(e,c){for(let l=0,u=0;l<e.children.length&&u<=c;l++){let d=e.children[l],f=u+d.length;f>=c&&(d.isComposite()?s(d,c-u):(!a||n&&a.isHidden&&(t>0&&!(a.flags&32)||n&&xi(a,d)))&&(f>c||d.flags&32&&t<=1)?(a=d,o=c-u):(u<c||d.flags&16&&!(n&&d.isHidden)&&t>=-1)&&(r=d,i=c-u)),u=f}}s(this,e);let c=(t<0?r:a)||r||a;return c?{tile:c,offset:c==r?i:o}:null}coordsIn(e,t,n){let r=this.resolveInline(e,t,!0);return r?r.tile.coordsIn(Math.max(0,r.offset),t,n):bi(this)}domIn(e,t){let n=this.resolveInline(e,t);if(n){let{tile:e,offset:r}=n;if(this.dom.contains(e.dom))return e.isText()?new ur(e.dom,Math.min(e.dom.nodeValue.length,r)):e.domPosFor(r,e.flags&16?1:e.flags&32?-1:t);let i=n.tile.parent,a=!1;for(let e of i.children){if(a)return new ur(e.dom,0);e==n.tile&&(a=!0)}}return new ur(this.dom,0)}};function bi(e){let t=e.dom.lastChild;if(!t)return e.dom.getBoundingClientRect();let n=zn(t);return n[n.length-1]||null}function xi(e,t){let n=e.coordsIn(0,1),r=t.coordsIn(0,1);return n&&r&&r.top<n.bottom}var Si=class e extends hi{constructor(e,t){super(e),this.mark=t}get domAttrs(){return this.mark.attrs}static of(t,n){let r=new e(n||document.createElement(t.tagName),t);return n||(r.flags|=4),r}},Ci=class e extends G{constructor(e,t){super(e,t.length),this.text=t}sync(e){this.flags&2||(super.sync(e),this.dom.nodeValue!=this.text&&(e&&e.node==this.dom&&(e.written=!0),this.dom.nodeValue=this.text))}isText(){return!0}toString(){return JSON.stringify(this.text)}coordsIn(e,t,n){let r=this.dom.nodeValue.length;e>r&&(e=r);let i=e,a=e,o=0;e==0&&t<0||e==r&&t>=0?V.chrome||V.gecko||(e?(i--,o=1):a<r&&(a++,o=-1)):t<0?i--:a<r&&a++;let s=rr(this.dom,i,a).getClientRects();if(!s.length)return null;let c=s[(o?o<0:t>=0)?0:s.length-1];return V.safari&&!o&&c.width==0&&(c=Array.prototype.find.call(s,e=>e.width)||c),n==null?c:Gn(c,(o?o>0:t<0)==n)}static of(t,n){let r=new e(n||document.createTextNode(t),t);return n||(r.flags|=2),r}},wi=class e extends G{constructor(e,t,n,r){super(e,t,r),this.widget=n}isWidget(){return!0}get isHidden(){return this.widget.isHidden}covers(e){return this.flags&48?!1:(this.flags&(e<0?64:128))>0}coordsIn(e,t){return this.coordsInWidget(e,t,!1)}coordsInWidget(e,t,n){let r=this.widget.coordsAt(this.dom,e,t);if(r)return r;if(n)return Gn(this.dom.getBoundingClientRect(),this.length?e==0:t<=0);{let t=this.dom.getClientRects(),n=null;if(!t.length)return null;let r=this.flags&16?!0:this.flags&32?!1:e>0;for(let i=r?t.length-1:0;n=t[i],!(e>0?i==0:i==t.length-1||n.top<n.bottom);i+=r?-1:1);return Gn(n,!r)}}get overrideDOMText(){if(!this.length)return k.empty;let{root:e}=this;if(!e)return k.empty;let t=this.posAtStart;return e.view.state.doc.slice(t,t+this.length)}destroy(){super.destroy(),this.widget.destroy(this.dom)}static of(t,n,r,i,a){return a||(a=t.toDOM(n),t.editable||(a.contentEditable=`false`)),new e(a,r,t,i)}},Ti=class extends G{constructor(e){let t=document.createElement(`img`);t.className=`cm-widgetBuffer`,t.setAttribute(`aria-hidden`,`true`),super(t,0,e)}get isHidden(){return!0}get overrideDOMText(){return k.empty}coordsIn(e,t,n){let r=this.dom.getBoundingClientRect();return n==null?r:Gn(r,t>0==n)}},Ei=class{constructor(e){this.index=0,this.beforeBreak=!1,this.parents=[],this.tile=e}advance(e,t,n){let{tile:r,index:i,beforeBreak:a,parents:o}=this;for(;e||t>0;)if(!r.isComposite()){let t=r.length;if(i<t&&e){let a=Math.min(e,t-i);n&&n.skip(r,i,i+a),e-=a,i+=a}if(i==t)a=!!r.breakAfter,{tile:r,index:i}=o.pop(),i++;else if(!e)break}else if(a){if(!e)break;n&&n.break(),e--,a=!1}else if(i==r.children.length){if(!e&&!o.length)break;n&&n.leave(r),a=!!r.breakAfter,{tile:r,index:i}=o.pop(),i++}else{let s=r.children[i],c=s.breakAfter;(t>0?s.length<=e:s.length<e)&&(!n||n.skip(s,0,s.length)!==!1||!s.isComposite)?(a=!!c,i++,e-=s.length):(o.push({tile:r,index:i}),r=s,i=0,n&&s.isComposite()&&n.enter(s))}return this.tile=r,this.index=i,this.beforeBreak=a,this}get root(){return this.parents.length?this.parents[0].tile:this.tile}},Di=class{constructor(e,t,n,r){this.from=e,this.to=t,this.wrapper=n,this.rank=r}},Oi=class{constructor(e,t,n){this.cache=e,this.root=t,this.blockWrappers=n,this.curLine=null,this.lastBlock=null,this.afterWidget=null,this.pos=0,this.wrappers=[],this.wrapperPos=0}addText(e,t,n,r){this.flushBuffer();let i=this.ensureMarks(t,n),a=i.lastChild;if(a&&a.isText()&&!(a.flags&8)&&a.length+e.length<512){this.cache.reused.set(a,2);let t=i.children[i.children.length-1]=new Ci(a.dom,a.text+e);t.parent=i}else i.append(r||Ci.of(e,this.cache.find(Ci)?.dom));this.pos+=e.length,this.afterWidget=null}addComposition(e,t){let n=this.curLine;n.dom!=t.line.dom&&(n.setDOM(this.cache.reused.has(t.line)?Ri(t.line.dom):t.line.dom),this.cache.reused.set(t.line,2));let r=n;for(let e=t.marks.length-1;e>=0;e--){let n=t.marks[e],i=r.lastChild;if(i instanceof Si&&i.mark.eq(n.mark))i.dom!=n.dom&&i.setDOM(Ri(n.dom)),r=i;else{let{dom:e}=n;this.cache.reused.get(n)&&G.get(n.dom)&&(e=Ri(n.dom));let t=Si.of(n.mark,e);r.append(t),r=t}this.cache.reused.set(n,2)}let i=G.get(e.text);i&&this.cache.reused.set(i,2);let a=new Ci(e.text,e.text.nodeValue);a.flags|=8,this.pos=e.range.toB,r.append(a)}addInlineWidget(e,t,n){let r=this.afterWidget&&e.flags&48&&(this.afterWidget.flags&48)==(e.flags&48);r||this.flushBuffer();let i=this.ensureMarks(t,n);!r&&!(e.flags&16)&&i.append(this.getBuffer(1)),i.append(e),this.pos+=e.length,this.afterWidget=e}addMark(e,t,n){this.flushBuffer(),this.ensureMarks(t,n).append(e),this.pos+=e.length,this.afterWidget=null}addBlockWidget(e){this.getBlockPos().append(e),this.pos+=e.length,this.lastBlock=e,this.endLine()}continueWidget(e){let t=this.afterWidget||this.lastBlock;t.length+=e,this.pos+=e}addLineStart(e,t){e||=Fi;let n=yi.start(e,t||this.cache.find(yi)?.dom,!!t);this.getBlockPos().append(this.lastBlock=this.curLine=n)}addLine(e){this.getBlockPos().append(e),this.pos+=e.length,this.lastBlock=e,this.endLine()}addBreak(){this.lastBlock.flags|=1,this.endLine(),this.pos++}addLineStartIfNotCovered(e){this.blockPosCovered()||this.addLineStart(e)}ensureLine(e){this.curLine||this.addLineStart(e)}ensureMarks(e,t){let n=this.curLine;for(let r=e.length-1;r>=0;r--){let i=e[r],a;if(t>0&&(a=n.lastChild)&&a instanceof Si&&a.mark.eq(i))n=a,t--;else{let e=Si.of(i,this.cache.find(Si,e=>e.mark.eq(i))?.dom);n.append(e),n=e,t=0}}return n}endLine(){if(this.curLine){this.flushBuffer();let e=this.curLine.lastChild;(!e||!Ni(this.curLine,!1)||e.dom.nodeName!=`BR`&&e.isWidget()&&!(V.ios&&Ni(this.curLine,!0)))&&this.curLine.append(this.cache.findWidget(Bi,0,32)||new wi(Bi.toDOM(),0,Bi,32)),this.curLine=this.afterWidget=null}}updateBlockWrappers(){this.wrapperPos>this.pos+1e4&&(this.blockWrappers.goto(this.pos),this.wrappers.length=0);for(let e=this.wrappers.length-1;e>=0;e--)this.wrappers[e].to<this.pos&&this.wrappers.splice(e,1);for(let e=this.blockWrappers;e.value&&e.from<=this.pos;e.next())if(e.to>=this.pos){let t=e.rank*102+e.value.rank,n=new Di(e.from,e.to,e.value,t),r=this.wrappers.length;for(;r>0&&(this.wrappers[r-1].rank-n.rank||this.wrappers[r-1].to-n.to)<0;)r--;this.wrappers.splice(r,0,n)}this.wrapperPos=this.pos}getBlockPos(){this.updateBlockWrappers();let e=this.root;for(let t of this.wrappers){let n=e.lastChild;if(t.from<this.pos&&n instanceof vi&&n.wrapper.eq(t.wrapper))e=n;else{let n=vi.of(t.wrapper,this.cache.find(vi,e=>e.wrapper.eq(t.wrapper))?.dom);e.append(n),e=n}}return e}blockPosCovered(){let e=this.lastBlock;return e!=null&&!e.breakAfter&&(!e.isWidget()||(e.flags&160)>0)}getBuffer(e){let t=2|(e<0?16:32),n=this.cache.find(Ti,void 0,1);return n&&(n.flags=t),n||new Ti(t)}flushBuffer(){this.afterWidget&&!(this.afterWidget.flags&32)&&(this.afterWidget.parent.append(this.getBuffer(-1)),this.afterWidget=null)}},ki=class{constructor(e){this.skipCount=0,this.text=``,this.textOff=0,this.cursor=e.iter()}skip(e){this.textOff+e<=this.text.length?this.textOff+=e:(this.skipCount+=e-(this.text.length-this.textOff),this.text=``,this.textOff=0)}next(e){if(this.textOff==this.text.length){let{value:t,lineBreak:n,done:r}=this.cursor.next(this.skipCount);if(this.skipCount=0,r)throw Error(`Ran out of text content when drawing inline views`);this.text=t;let i=this.textOff=Math.min(e,t.length);return n?null:t.slice(0,i)}let t=Math.min(this.text.length,this.textOff+e),n=this.text.slice(this.textOff,t);return this.textOff=t,n}},Ai=[wi,yi,Ci,Si,Ti,vi,_i];for(let e=0;e<Ai.length;e++)Ai[e].bucket=e;var ji=class{constructor(e){this.view=e,this.buckets=Ai.map(()=>[]),this.index=Ai.map(()=>0),this.reused=new Map,this.dir=1}add(e){let t=e.constructor.bucket,n=this.buckets[t];n.length<6?n.push(e):n[this.index[t]=(this.index[t]+1)%6]=e}find(e,t,n=2){let r=e.bucket,i=this.buckets[r],a=this.index[r],[o,s,c]=this.dir>0?[0,i.length,1]:[i.length-1,-1,-1];for(let e=o;e!=s;e+=c){let o=(e+a)%i.length,s=i[o];if((!t||t(s))&&!this.reused.has(s))return i.splice(o,1),o<a&&this.index[r]--,this.reused.set(s,n),s}return null}findWidget(e,t,n){let r=this.buckets[0];if(r.length)for(let i=0,a=0;;i++){if(i==r.length){if(a)return null;a=1,i=0}let o=r[i];if(!this.reused.has(o)&&(a==0?o.widget.compare(e):o.widget.constructor==e.constructor&&e.updateDOM(o.dom,this.view,o.widget)))return r.splice(i,1),i<this.index[0]&&this.index[0]--,o.widget==e&&o.length==t&&(o.flags&497)==n?(this.reused.set(o,1),o):(this.reused.set(o,2),new wi(o.dom,t,e,o.flags&-498|n))}}reuse(e){return this.reused.set(e,1),e}maybeReuse(e,t=2){if(!this.reused.has(e))return this.reused.set(e,t),e.dom}clear(){for(let e=0;e<this.buckets.length;e++)this.buckets[e].length=this.index[e]=0}},Mi=class{constructor(e,t,n,r,i){this.view=e,this.decorations=r,this.disallowBlockEffectsFor=i,this.openWidget=!1,this.openMarks=0,this.cache=new ji(e),this.text=new ki(e.state.doc),this.builder=new Oi(this.cache,new _i(e,e.contentDOM),z.iter(n)),this.cache.reused.set(t,2),this.old=new Ei(t),this.reuseWalker={skip:(e,t,n)=>{if(this.cache.add(e),e.isComposite())return!1},enter:e=>this.cache.add(e),leave:()=>{},break:()=>{}}}run(e,t){let n=t&&this.getCompositionContext(t.text);for(let r=0,i=0,a=0;;){let o=a<e.length?e[a++]:null,s=o?o.fromA:this.old.root.length;if(s>r){let e=s-r;this.cache.dir=-1,this.preserve(e,!a,!o),this.cache.dir=1,r=s,i+=e}if(!o)break;t&&o.fromA<=t.range.fromA&&o.toA>=t.range.toA?(this.forward(o.fromA,t.range.fromA,t.range.fromA<t.range.toA?1:-1),this.emit(i,t.range.fromB),this.builder.flushBuffer(),this.cache.clear(),this.builder.addComposition(t,n),this.text.skip(t.range.toB-t.range.fromB),this.forward(t.range.fromA,o.toA),this.emit(t.range.toB,o.toB)):(this.forward(o.fromA,o.toA),this.emit(i,o.toB)),i=o.toB,r=o.toA}return this.builder.curLine&&this.builder.endLine(),this.builder.root}preserve(e,t,n){let r=Li(this.old),i=this.openMarks;this.old.advance(e,n?1:-1,{skip:(e,t,n)=>{if(e.isWidget()){if(this.openWidget)this.builder.continueWidget(n-t);else{let a=n>0||t<e.length?wi.of(e.widget,this.view,n-t,e.flags&496,this.cache.maybeReuse(e)):this.cache.reuse(e);a.flags&256?(a.flags&=-2,this.builder.addBlockWidget(a)):(this.builder.ensureLine(null),this.builder.addInlineWidget(a,r,i),i=r.length)}}else if(e.isText())this.builder.ensureLine(null),!t&&n==e.length&&!this.cache.reused.has(e)?this.builder.addText(e.text,r,i,this.cache.reuse(e)):(this.cache.add(e),this.builder.addText(e.text.slice(t,n),r,i)),i=r.length;else if(e.isLine())e.flags&=-2,this.cache.reused.set(e,1),this.builder.addLine(e);else if(e instanceof Ti)this.cache.add(e);else if(e instanceof Si)this.builder.ensureLine(null),this.builder.addMark(e,r,i),this.cache.reused.set(e,1),i=r.length;else return!1;this.openWidget=!1},enter:e=>{e.isLine()?this.builder.addLineStart(e.attrs,this.cache.maybeReuse(e)):(this.cache.add(e),e instanceof Si&&r.unshift(e.mark)),this.openWidget=!1},leave:e=>{e.isLine()?r.length&&=i=0:e instanceof Si&&(r.shift(),i=Math.min(i,r.length))},break:()=>{this.builder.addBreak(),this.openWidget=!1}}),this.text.skip(e)}emit(e,t){let n=null,r=this.builder,i=-1,a=z.spans(this.decorations,e,t,{point:(e,t,a,o,s,c)=>{if(a instanceof kn){if(this.disallowBlockEffectsFor[c]){if(a.block)throw RangeError(`Block decorations may not be specified via plugins`);if(t>this.view.state.doc.lineAt(e).to)throw RangeError(`Decorations that replace line breaks may not be specified via plugins`)}if(i=o.length,s>o.length)r.continueWidget(t-e);else{let i=a.widget||(a.block?zi.block:zi.inline),c=Pi(a),l=this.cache.findWidget(i,t-e,c)||wi.of(i,this.view,t-e,c);a.block?(a.startSide>0&&r.addLineStartIfNotCovered(n),r.addBlockWidget(l)):(r.ensureLine(n),r.addInlineWidget(l,o,s))}n=null}else n=Ii(n,a);t>e&&this.text.skip(t-e)},span:(e,t,a,o)=>{for(let i=e;i<t;){let s=this.text.next(Math.min(512,t-i));s==null?(r.addLineStartIfNotCovered(n),r.addBreak(),i++):(r.ensureLine(n),r.addText(s,a,i==e?o:a.length),i+=s.length),n=null}i=a.length}});i>-1&&(this.openWidget=a>i),this.openWidget||r.addLineStartIfNotCovered(n),this.openMarks=a}forward(e,t,n=1){t-e<=10?this.old.advance(t-e,n,this.reuseWalker):(this.old.advance(5,-1,this.reuseWalker),this.old.advance(t-e-10,-1),this.old.advance(5,n,this.reuseWalker))}getCompositionContext(e){let t=[],n=null;for(let r=e.parentNode;;r=r.parentNode){let e=G.get(r);if(r==this.view.contentDOM)break;e instanceof Si?t.push(e):e?.isLine()?n=e:e instanceof vi||(r.nodeName==`DIV`&&!n?n=new yi(r,Fi):n||t.push(Si.of(new Dn({tagName:r.nodeName.toLowerCase(),attributes:wn(r)}),r)))}return n?{line:n,marks:t}:null}};function Ni(e,t){let n=e=>{for(let r of e.children)if((t?r.isText():r.length)||n(r))return!0;return!1};return n(e)}function Pi(e){let t=e.isReplace?(e.startSide<0?64:0)|(e.endSide>0?128:0):e.startSide>0?32:16;return e.block&&(t|=256),t}var Fi={class:`cm-line`};function Ii(e,t){let n=t.spec.attributes,r=t.spec.class;return!n&&!r||(e||={class:`cm-line`},n&&yn(n,e),r&&(e.class+=` `+r)),e}function Li(e){let t=[];for(let n=e.parents.length;n>1;n--){let r=n==e.parents.length?e.tile:e.parents[n].tile;r instanceof Si&&t.push(r.mark)}return t}function Ri(e){let t=G.get(e);return t&&t.setDOM(e.cloneNode()),e}var zi=class extends Tn{constructor(e){super(),this.tag=e}eq(e){return e.tag==this.tag}toDOM(){return document.createElement(this.tag)}updateDOM(e){return e.nodeName.toLowerCase()==this.tag}get isHidden(){return!0}};zi.inline=new zi(`span`),zi.block=new zi(`div`);var Bi=new class extends Tn{toDOM(){return document.createElement(`br`)}get isHidden(){return!0}get editable(){return!0}},Vi=class{constructor(e){this.view=e,this.decorations=[],this.blockWrappers=[],this.dynamicDecorationMap=[!1],this.domChanged=null,this.hasComposition=null,this.editContextFormatting=H.none,this.lastCompositionAfterCursor=!1,this.minWidth=0,this.minWidthFrom=0,this.minWidthTo=0,this.impreciseAnchor=null,this.impreciseHead=null,this.forceSelection=!1,this.lastUpdate=Date.now(),this.updateDeco(),this.tile=new _i(e,e.contentDOM),this.updateInner([new fi(0,0,0,e.state.doc.length)],null)}update(e){let t=e.changedRanges;this.minWidth>0&&t.length&&(t.every(({fromA:e,toA:t})=>t<this.minWidthFrom||e>this.minWidthTo)?(this.minWidthFrom=e.changes.mapPos(this.minWidthFrom,1),this.minWidthTo=e.changes.mapPos(this.minWidthTo,1)):this.minWidth=this.minWidthFrom=this.minWidthTo=0),this.updateEditContextFormatting(e);let n=-1;this.view.inputState.composing>=0&&!this.view.observer.editContext&&(this.domChanged?.newSel?n=this.domChanged.newSel.head:!Qi(e.changes,this.hasComposition)&&!e.selectionSet&&(n=e.state.selection.main.head));let r=n>-1?Gi(this.view,e.changes,n):null;if(this.domChanged=null,this.hasComposition){let{from:n,to:r}=this.hasComposition;t=new fi(n,r,e.changes.mapPos(n,-1),e.changes.mapPos(r,1)).addToSet(t.slice())}this.hasComposition=r?{from:r.range.fromB,to:r.range.toB}:null,(V.ie||V.chrome)&&!r&&e&&e.state.doc.lines!=e.startState.doc.lines&&(this.forceSelection=!0);let i=this.decorations,a=this.blockWrappers;this.updateDeco();let o=Ji(i,this.decorations,e.changes);o.length&&(t=fi.extendWithRanges(t,o));let s=Xi(a,this.blockWrappers,e.changes);return s.length&&(t=fi.extendWithRanges(t,s)),r&&!t.some(e=>e.fromA<=r.range.fromA&&e.toA>=r.range.toA)&&(t=r.range.addToSet(t.slice())),this.tile.flags&2&&t.length==0?!1:(this.updateInner(t,r),e.transactions.length&&(this.lastUpdate=Date.now()),!0)}updateInner(e,t){this.view.viewState.setMustMeasure();let{observer:n}=this.view;n.ignore(()=>{if(t||e.length){let n=this.tile,r=new Mi(this.view,n,this.blockWrappers,this.decorations,this.dynamicDecorationMap);t&&G.get(t.text)&&r.cache.reused.set(G.get(t.text),2),this.tile=r.run(e,t),Hi(n,r.cache.reused)}this.tile.dom.style.height=this.view.viewState.contentHeight/this.view.scaleY+`px`,this.tile.dom.style.flexBasis=this.minWidth?this.minWidth+`px`:``;let r=V.chrome||V.ios?{node:n.selectionRange.focusNode,written:!1}:void 0;this.tile.sync(r),r&&(r.written||n.selectionRange.focusNode!=r.node||!this.tile.dom.contains(r.node))&&(this.forceSelection=!0),this.tile.dom.style.height=``});let r=[];if(this.view.viewport.from||this.view.viewport.to<this.view.state.doc.length)for(let e of this.tile.children)e.isWidget()&&e.widget instanceof $i&&r.push(e.dom);n.updateGaps(r)}updateEditContextFormatting(e){this.editContextFormatting=this.editContextFormatting.map(e.changes);for(let t of e.transactions)for(let e of t.effects)e.is(Kr)&&(this.editContextFormatting=e.value)}updateSelection(e=!1,t=!1){let{view:n}=this;(e||!n.observer.selectionRange.focusNode)&&n.observer.readSelectionRange();let{dom:r}=this.tile,i=n.root.activeElement,a=i==r,o=!a&&!(n.state.facet(Jr)||r.tabIndex>-1)&&Rn(r,n.observer.selectionRange)&&!(i&&r.contains(i));if(!(a||t||o))return;if(n.inputState.androidSelection>-1){n.inputState.androidSelectionNeedsFlush=!0;return}let s=this.forceSelection;this.forceSelection=!1;let c=n.state.selection.main,l,u;if(c.empty?u=l=this.inlineDOMNearPos(c.anchor,c.assoc||1):(u=this.inlineDOMNearPos(c.head,c.head==c.from?1:-1),l=this.inlineDOMNearPos(c.anchor,c.anchor==c.from?1:-1)),V.gecko&&c.empty&&!this.hasComposition&&Ui(l)){let e=document.createTextNode(``);n.observer.ignore(()=>l.node.insertBefore(e,l.node.childNodes[l.offset]||null)),l=u=new ur(e,0),s=!0}let d=n.observer.selectionRange;!s&&d.focusNode&&(Bn(l.node,l.offset,d.anchorNode,d.anchorOffset)&&Bn(u.node,u.offset,d.focusNode,d.focusOffset)||this.suppressWidgetCursorChange(d,c))||(n.observer.ignore(()=>{V.android&&V.chrome&&r.contains(d.focusNode)&&Zi(d.focusNode,r)&&(r.blur(),r.focus({preventScroll:!0}));let e=In(n.root);if(e){if(c.empty){if(V.gecko){let e=Ki(l.node,l.offset);if(e&&e!=3){let t=(e==1?cr:lr)(l.node,l.offset);t&&(l=new ur(t.node,t.offset))}}e.collapse(l.node,l.offset),c.bidiLevel!=null&&e.caretBidiLevel!==void 0&&(e.caretBidiLevel=c.bidiLevel)}else if(e.extend){e.collapse(l.node,l.offset);try{e.extend(u.node,u.offset)}catch{}}else{let t=document.createRange();c.anchor>c.head&&([l,u]=[u,l]),t.setEnd(u.node,u.offset),t.setStart(l.node,l.offset),e.removeAllRanges(),e.addRange(t)}}o&&n.root.activeElement==r&&(r.blur(),i&&i.focus())}),n.observer.setSelectionRange(l,u)),this.impreciseAnchor=l.precise?null:new ur(d.anchorNode,d.anchorOffset),this.impreciseHead=u.precise?null:new ur(d.focusNode,d.focusOffset)}suppressWidgetCursorChange(e,t){return this.hasComposition&&t.empty&&Bn(e.focusNode,e.focusOffset,e.anchorNode,e.anchorOffset)&&this.posFromDOM(e.focusNode,e.focusOffset)==t.head}enforceCursorAssoc(){if(this.hasComposition)return;let{view:e}=this,t=e.state.selection.main,n=In(e.root),{anchorNode:r,anchorOffset:i}=e.observer.selectionRange;if(!n||!t.empty||!t.assoc||!n.modify)return;let a=this.lineAt(t.head,t.assoc);if(!a)return;let o=a.posAtStart;if(t.head==o||t.head==o+a.length)return;let s=this.coordsAt(t.head,-1),c=this.coordsAt(t.head,1);if(!s||!c||s.bottom>c.top)return;let l=this.domAtPos(t.head+t.assoc,t.assoc);n.collapse(l.node,l.offset),n.modify(`move`,t.assoc<0?`forward`:`backward`,`lineboundary`),e.observer.readSelectionRange();let u=e.observer.selectionRange;e.docView.posFromDOM(u.anchorNode,u.anchorOffset)!=t.from&&n.collapse(r,i)}posFromDOM(e,t){let n=this.tile.nearest(e);if(!n)return this.tile.dom.compareDocumentPosition(e)&2?0:this.view.state.doc.length;let r=n.posAtStart;if(n.isComposite()){let i;if(e==n.dom)i=n.dom.childNodes[t];else{let r=Wn(e)==0?0:t==0?-1:1;for(;;){let t=e.parentNode;if(t==n.dom)break;r==0&&t.firstChild!=t.lastChild&&(r=e==t.firstChild?-1:1),e=t}i=r<0?e:e.nextSibling}if(i==n.dom.firstChild)return r;for(;i&&!G.get(i);)i=i.nextSibling;if(!i)return r+n.length;for(let e=0,t=r;;e++){let r=n.children[e];if(r.dom==i)return t;t+=r.length+r.breakAfter}}else if(n.isText())return e==n.dom?r+t:r+(t?n.length:0);else return r}domAtPos(e,t){let{tile:n,offset:r}=this.tile.resolveBlock(e,t);return n.isWidget()?n.domPosFor(r,t):n.domIn(r,t)}inlineDOMNearPos(e,t){let n,r=-1,i=!1,a,o=-1,s=!1;return this.tile.blockTiles((t,c)=>{if(t.isWidget()){if(t.flags&32&&c>=e)return!0;t.flags&16&&(i=!0)}else{let l=c+t.length;if(c<=e&&(n=t,r=e-c,i=l<e),l>=e&&!a&&(a=t,o=e-c,s=c>e),c>e&&a)return!0}}),!n&&!a?this.domAtPos(e,t):(i&&a?n=null:s&&n&&(a=null),n&&t<0||!a?n.domIn(r,t):a.domIn(o,t))}coordsAt(e,t,n){let{tile:r,offset:i}=this.tile.resolveBlock(e,t);return r.isWidget()?r.widget instanceof $i?null:r.coordsInWidget(i,t,!0):r.coordsIn(i,t,n)}lineAt(e,t){let{tile:n}=this.tile.resolveBlock(e,t);return n.isLine()?n:null}coordsForChar(e){let{tile:t,offset:n}=this.tile.resolveBlock(e,1);if(!t.isLine())return null;function r(e,t){if(e.isComposite())for(let n of e.children){if(n.length>=t){let e=r(n,t);if(e)return e}if(t-=n.length,t<0)break}else if(e.isText()&&t<e.length){let n=Se(e.text,t);if(n==t)return null;let r=rr(e.dom,t,n).getClientRects();for(let e=0;e<r.length;e++){let t=r[e];if(e==r.length-1||t.top<t.bottom&&t.left<t.right)return t}}return null}return r(t,n)}measureVisibleLineHeights(e){let t=[],{from:n,to:r}=e,i=this.view.contentDOM.clientWidth,a=i>Math.max(this.view.scrollDOM.clientWidth,this.minWidth)+1,o=-1,s=this.view.textDirection==U.LTR,c=0,l=(e,u,d)=>{for(let f=0;f<e.children.length&&!(u>r);f++){let r=e.children[f],p=u+r.length,m=r.dom.getBoundingClientRect(),{height:h}=m;if(d&&!f&&(c+=m.top-d.top),r instanceof vi)p>n&&l(r,u,m);else if(u>=n&&(c>0&&t.push(-c),t.push(h+c),c=0,a)){let e=r.dom.lastChild,t=e?zn(e):[];if(t.length){let e=t[t.length-1],n=s?e.right-m.left:m.right-e.left;n>o&&(o=n,this.minWidth=i,this.minWidthFrom=u,this.minWidthTo=p)}}d&&f==e.children.length-1&&(c+=d.bottom-m.bottom),u=p+r.breakAfter}};return l(this.tile,0,null),t}textDirectionAt(e){let{tile:t}=this.tile.resolveBlock(e,1);return getComputedStyle(t.dom).direction==`rtl`?U.RTL:U.LTR}measureTextSize(){let e=this.tile.blockTiles(e=>{if(e.isLine()&&e.children.length&&e.length<=20){let t=0,n;for(let r of e.children){if(!r.isText()||/[^ -~]/.test(r.text))return;let e=zn(r.dom);if(e.length!=1)return;t+=e[0].width,n=e[0].height}if(t)return{lineHeight:e.dom.getBoundingClientRect().height,charWidth:t/e.length,textHeight:n}}});if(e)return e;let t=document.createElement(`div`),n,r,i;return t.className=`cm-line`,t.style.width=`99999px`,t.style.position=`absolute`,t.textContent=`abc def ghi jkl mno pqr stu`,this.view.observer.ignore(()=>{this.tile.dom.appendChild(t);let e=zn(t.firstChild)[0];n=t.getBoundingClientRect().height,r=e&&e.width?e.width/27:7,i=e&&e.height?e.height:n,t.remove()}),{lineHeight:n,charWidth:r,textHeight:i}}computeBlockGapDeco(){let e=[],t=this.view.viewState;for(let n=0,r=0;;r++){let i=r==t.viewports.length?null:t.viewports[r],a=i?i.from-1:this.view.state.doc.length;if(a>n){let r=(t.lineBlockAt(a).bottom-t.lineBlockAt(n).top)/this.view.scaleY;e.push(H.replace({widget:new $i(r),block:!0,inclusive:!0,isBlockGap:!0}).range(n,a))}if(!i)break;n=i.to+1}return H.set(e)}updateDeco(){let e=1,t=this.view.state.facet(ti).map(t=>(this.dynamicDecorationMap[e++]=typeof t==`function`)?t(this.view):t),n=!1,r=this.view.state.facet(ri).map((e,t)=>{let r=typeof e==`function`;return r&&(n=!0),r?e(this.view):e});for(r.length&&(this.dynamicDecorationMap[e++]=n,t.push(z.join(r))),this.decorations=[this.editContextFormatting,...t,this.computeBlockGapDeco(),this.view.viewState.lineGapDeco];e<this.decorations.length;)this.dynamicDecorationMap[e++]=!1;this.blockWrappers=this.view.state.facet(ni).map(e=>typeof e==`function`?e(this.view):e)}scrollIntoView(e){if(e.isSnapshot){let t=this.view.viewState.lineBlockAt(e.range.head);this.view.scrollDOM.scrollTop=t.top-e.yMargin,this.view.scrollDOM.scrollLeft=e.xMargin;return}for(let t of this.view.state.facet(Ur))try{if(t(this.view,e.range,e))return!0}catch(e){qr(this.view.state,e,`scroll handler`)}let{range:t}=e,n=this.coordsAt(t.head,t.assoc||(t.head>t.anchor?-1:1)),r;if(!n)return;!t.empty&&(r=this.coordsAt(t.anchor,t.anchor>t.head?-1:1))&&(n={left:Math.min(n.left,r.left),top:Math.min(n.top,r.top),right:Math.max(n.right,r.right),bottom:Math.max(n.bottom,r.bottom)});let{offsetWidth:i,offsetHeight:a}=this.view.scrollDOM;if(Yn(this.view.scrollDOM,n,ui(this.view),t.head<t.anchor?-1:1,e.x,e.y,Math.max(Math.min(e.xMargin,i),-i),Math.max(Math.min(e.yMargin,a),-a),this.view.textDirection==U.LTR),window.visualViewport&&window.innerHeight-window.visualViewport.height>1&&(n.top>window.visualViewport.offsetTop+window.visualViewport.height||n.bottom<window.visualViewport.offsetTop)){let e=this.view.docView.lineAt(t.head,1);if(e){let t=Qn(e.dom);e.dom.scrollIntoView({block:`nearest`}),$n(t,!1)}}}lineHasWidget(e){let t=e=>e.isWidget()||e.children.some(t);return t(this.tile.resolveBlock(e,1).tile)}destroy(){Hi(this.tile)}};function Hi(e,t){let n=t?.get(e);if(n!=1){n??e.destroy();for(let n of e.children)Hi(n,t)}}function Ui(e){return Pn(e.node)&&e.node.firstChild&&(e.offset==0||e.node.childNodes[e.offset-1].contentEditable==`false`)&&(e.offset==e.node.childNodes.length||e.node.childNodes[e.offset].contentEditable==`false`)}function Wi(e,t){let n=e.observer.selectionRange;if(!n.focusNode)return null;let r=cr(n.focusNode,n.focusOffset),i=lr(n.focusNode,n.focusOffset),a=r||i;if(i&&r&&i.node!=r.node){let t=G.get(i.node);if(!t||t.isText()&&t.text!=i.node.nodeValue)a=i;else if(e.docView.lastCompositionAfterCursor){let e=G.get(r.node);!e||e.isText()&&e.text!=r.node.nodeValue||(a=i)}}if(e.docView.lastCompositionAfterCursor=a!=r,!a)return null;let o=t-a.offset;return{from:o,to:o+a.node.nodeValue.length,node:a.node}}function Gi(e,t,n){let r=Wi(e,n);if(!r)return null;let{node:i,from:a,to:o}=r,s=i.nodeValue;if(/[\n\r]/.test(s)||e.state.doc.sliceString(r.from,r.to)!=s)return null;let c=t.invertedDesc;return{range:new fi(c.mapPos(a),c.mapPos(o),a,o),text:i}}function Ki(e,t){return Pn(e)?(t&&e.childNodes[t-1].contentEditable==`false`?1:0)|(t<e.childNodes.length&&e.childNodes[t].contentEditable==`false`?2:0):0}var qi=class{constructor(){this.changes=[]}compareRange(e,t){Mn(e,t,this.changes)}comparePoint(e,t){Mn(e,t,this.changes)}boundChange(e){Mn(e,e,this.changes)}};function Ji(e,t,n){let r=new qi;return z.compare(e,t,n,r),r.changes}var Yi=class{constructor(){this.changes=[]}compareRange(e,t){Mn(e,t,this.changes)}comparePoint(){}boundChange(e){Mn(e,e,this.changes)}};function Xi(e,t,n){let r=new Yi;return z.compare(e,t,n,r),r.changes}function Zi(e,t){for(let n=e;n&&n!=t;n=n.assignedSlot||n.parentNode)if(Pn(n)&&n.contentEditable==`false`)return!0;return!1}function Qi(e,t){let n=!1;return t&&e.iterChangedRanges((e,r)=>{e<t.to&&r>t.from&&(n=!0)}),n}var $i=class extends Tn{constructor(e){super(),this.height=e}toDOM(){let e=document.createElement(`div`);return e.className=`cm-gap`,this.updateDOM(e),e}eq(e){return e.height==this.height}updateDOM(e){return e.style.height=this.height+`px`,!0}get editable(){return!0}get estimatedHeight(){return this.height}ignoreEvent(){return!1}};function ea(e,t,n=1){let r=e.charCategorizer(t),i=e.doc.lineAt(t),a=t-i.from;if(i.length==0)return P.cursor(t);a==0?n=1:a==i.length&&(n=-1);let o=a,s=a;n<0?o=Se(i.text,a,!1):s=Se(i.text,a);let c=r(i.text.slice(o,s));for(;o>0;){let e=Se(i.text,o,!1);if(r(i.text.slice(e,o))!=c)break;o=e}for(;s<i.length;){let e=Se(i.text,s);if(r(i.text.slice(s,e))!=c)break;s=e}return P.undirectionalRange(o+i.from,s+i.from)}function ta(e,t,n,r,i){let a=Math.round((r-t.left)*e.defaultCharacterWidth);if(e.lineWrapping&&n.height>e.defaultLineHeight*1.5){let t=e.viewState.heightOracle.textHeight,r=Math.floor((i-n.top-(e.defaultLineHeight-t)*.5)/t);a+=r*e.viewState.heightOracle.lineLength}let o=e.state.sliceDoc(n.from,n.to);return n.from+Gt(o,a,e.state.tabSize)}function na(e,t,n){let r=e.lineBlockAt(t);if(Array.isArray(r.type)){let e;for(let i of r.type){if(i.from>t)break;if(!(i.to<t)){if(i.from<t&&i.to>t)return i;(!e||i.type==En.Text&&(e.type!=i.type||(n<0?i.from<t:i.to>t)))&&(e=i)}}return e||r}return r}function ra(e,t,n,r){let i=na(e,t.head,t.assoc||-1),a=!r||i.type!=En.Text||!(e.lineWrapping||i.widgetLineBreaks)?null:e.coordsAtPos(t.assoc<0&&t.head>i.from?t.head-1:t.head);if(a){let t=e.dom.getBoundingClientRect(),r=e.textDirectionAt(i.from),o=e.posAndSideAtCoords({x:n==(r==U.LTR)?t.right-1:t.left+1,y:(a.top+a.bottom)/2});if(o)return P.cursor(o.pos,o.assoc)}return P.cursor(n?i.to:i.from,n?1:-1)}function ia(e,t,n,r){let i=e.state.doc.lineAt(t.head),a=e.bidiSpans(i),o=e.textDirectionAt(i.from);for(let s=t,c=null;;){let t=Ar(i,a,o,s,n),l=kr;if(!t){if(i.number==(n?e.state.doc.lines:1))return s;l=`
`,i=e.state.doc.line(i.number+(n?1:-1)),a=e.bidiSpans(i),t=n?P.cursor(i.from,-1):P.cursor(i.to,1)}if(!c){if(!r)return t;c=r(l)}else if(!c(l))return s;s=t}}function aa(e,t,n){let r=e.state.charCategorizer(t),i=r(n);return e=>{let t=r(e);return i==L.Space&&(i=t),i==t}}function oa(e,t,n,r){let i=t.head,a=n?1:-1;if(i==(n?e.state.doc.length:0))return P.cursor(i,t.assoc);let o=t.goalColumn,s,c=e.contentDOM.getBoundingClientRect(),l=e.coordsAtPos(i,t.assoc||((t.empty?n:t.head==t.from)?1:-1)),u=e.documentTop;if(l)o??=l.left-c.left,s=a<0?l.top:l.bottom;else{let t=e.viewState.lineBlockAt(i);o??=Math.min(c.right-c.left,e.defaultCharacterWidth*(i-t.from)),s=(a<0?t.top:t.bottom)+u}let d=c.left+o,f=e.viewState.heightOracle.textHeight>>1,p=r??f;for(let t=0;;t+=f){let r=s+(p+t)*a,i=da(e,{x:d,y:r},!1,a);if(n?r>c.bottom:r<c.top)return P.cursor(i.pos,i.assoc);let l=e.coordsAtPos(i.pos,i.assoc),u=l?(l.top+l.bottom)/2:0;if(!l||(n?u>s:u<s))return P.cursor(i.pos,i.assoc,void 0,o)}}function sa(e,t,n){for(;;){let r=0;for(let i of e)i.between(t-1,t+1,(e,i,a)=>{if(t>e&&t<i){let a=r||n||(t-e<i-t?-1:1);t=a<0?e:i,r=a}});if(!r)return t}}function ca(e,t){let n=null;for(let r=0;r<t.ranges.length;r++){let i=t.ranges[r],a=null;if(i.empty){let t=sa(e,i.from,0);t!=i.from&&(a=P.cursor(t,-1))}else{let t=sa(e,i.from,-1),n=sa(e,i.to,1);(t!=i.from||n!=i.to)&&(a=i.undirectional?P.undirectionalRange(i.from,i.to):P.range(i.from==i.anchor?t:n,i.from==i.head?t:n))}a&&(n||=t.ranges.slice(),n[r]=a)}return n?P.create(n,t.mainIndex):t}function la(e,t,n){let r=sa(e.state.facet(ii).map(t=>t(e)),n.from,t.head>n.from?-1:1);return r==n.from?n:P.cursor(r,r<n.from?1:-1)}var ua=class{constructor(e,t){this.pos=e,this.assoc=t}};function da(e,t,n,r){let i=e.contentDOM.getBoundingClientRect(),a=i.top+e.viewState.paddingTop,{x:o,y:s}=t,c=s-a,l;for(;;){if(c<0)return new ua(0,1);if(c>e.viewState.docHeight)return new ua(e.state.doc.length,-1);if(l=e.elementAtHeight(c),r==null)break;if(l.type==En.Text){if(r<0?l.to<e.viewport.from:l.from>e.viewport.to)break;let t=e.docView.coordsAt(r<0?l.from:l.to,r>0?-1:1);if(t&&(r<0?t.top<=c+a:t.bottom>=c+a))break}let t=e.viewState.heightOracle.textHeight/2;c=r>0?l.bottom+t:l.top-t}if(e.viewport.from>=l.to||e.viewport.to<=l.from){if(n)return null;if(l.type==En.Text){let t=ta(e,i,l,o,s);return new ua(t,t==l.from?1:-1)}}if(l.type!=En.Text)return c<(l.top+l.bottom)/2?new ua(l.from,1):new ua(l.to,-1);let u=e.docView.lineAt(l.from,2);return u&&u.length==l.length||(u=e.docView.lineAt(l.from,-2)),new fa(e,o,s,e.textDirectionAt(l.from)).scanTile(u,l.from)}var fa=class{constructor(e,t,n,r){this.view=e,this.x=t,this.y=n,this.baseDir=r,this.line=null,this.spans=null}bidiSpansAt(e){return(!this.line||this.line.from>e||this.line.to<e)&&(this.line=this.view.state.doc.lineAt(e),this.spans=this.view.bidiSpans(this.line)),this}baseDirAt(e,t){let{line:n,spans:r}=this.bidiSpansAt(e);return r[br.find(r,e-n.from,-1,t)].level==this.baseDir}dirAt(e,t){let{line:n,spans:r}=this.bidiSpansAt(e);return r[br.find(r,e-n.from,-1,t)].dir}bidiIn(e,t){let{spans:n,line:r}=this.bidiSpansAt(e);return n.length>1||n.length&&(n[0].level!=this.baseDir||n[0].to+r.from<t)}scan(e,t,n=!1){let r=0,i=e.length-1,a=new Set,o=this.bidiIn(e[0],e[i]),s,c,l=-1,u=1e9,d;for(;r<i;){let n=i-r,f=r+i>>1;e:if(a.has(f)){for(let e=1;e<n;e++){let t=f+e;if(t>=i&&(t-=n),!a.has(t)){f=t;break e}}break}a.add(f);let p=t(f),m=0;if(p)for(let e=0;e<p.length;e++){let t=p[e];if(!(t.width==0&&p.length>1)){if(t.bottom<this.y)(!s||s.bottom<t.bottom)&&(s=t),m=1;else if(t.top>this.y)(!c||c.top>t.top)&&(c=t),m=-1;else{let e=t.left>this.x?this.x-t.left:t.right<this.x?this.x-t.right:0,n=Math.abs(e);n<u&&(l=f,u=n,d=t),e&&(m=e<0==(this.baseDir==U.LTR)?-1:1)}}}m==-1&&(!o||this.baseDirAt(e[f],1))?i=f:m==1&&(!o||this.baseDirAt(e[f+1],-1))&&(r=f+1)}if(!d){if(!c&&!s)return{i:0,after:!1};let n=s&&(!c||this.y-s.bottom<c.top-this.y)?s:c;return this.y=(n.top+n.bottom)/2,this.scan(e,t,!0)}if(u&&!n){let{top:n,bottom:r}=d;if(s&&s.bottom>(n+n+r)/3)return this.y=s.bottom-1,this.scan(e,t,!0);if(c&&c.top<(n+r+r)/3)return this.y=c.top+1,this.scan(e,t,!0)}let f=(o?this.dirAt(e[l],1):this.baseDir)==U.LTR;return{i:l,after:this.x>(d.left+d.right)/2==f}}scanText(e,t){let n=[];for(let r=0;r<e.length;r=Se(e.text,r))n.push(t+r);n.push(t+e.length);let r=this.scan(n,r=>{let i=n[r]-t,a=n[r+1]-t;return rr(e.dom,i,a).getClientRects()});return r.after?new ua(n[r.i+1],-1):new ua(n[r.i],1)}scanTile(e,t){if(!e.length)return new ua(t,1);if(e.children.length==1){let n=e.children[0];if(n.isText())return this.scanText(n,t);if(n.isComposite())return this.scanTile(n,t)}let n=[t];for(let r=0,i=t;r<e.children.length;r++)n.push(i+=e.children[r].length);let r=this.scan(n,t=>{let n=e.children[t];return n.flags&48?null:(Pn(n.dom)?n.dom:rr(n.dom,0,n.length)).getClientRects()}),i=e.children[r.i],a=n[r.i];return i.isText()?this.scanText(i,a):i.isComposite()?this.scanTile(i,a):r.after?new ua(n[r.i+1],-1):new ua(a,1)}},pa=`￿`,ma=class{constructor(e,t){this.points=e,this.text=``,this.afterBreak=!0,this.lineSeparator=t.state.facet(R.lineSeparator)}append(e){this.text+=e,e.length&&(this.afterBreak=!1)}lineBreak(){this.text+=pa,this.afterBreak=!0}readRange(e,t,n){for(let r=e;r;)if(t){let e=r.nextSibling;if(!e){r=r.parentNode;let e=G.get(r);if(e&&!e.parent)break;this.findPointAtEnd(r),(e?e.breakAfter:Hn(r)&&!ga(r,n))&&this.lineBreak()}else if(e==n)break;else r=e,t=!1}else{this.findPointBefore(r);let e=G.get(r),i=e&&e.overrideDOMText;if(i!=null){this.findPointInside(r,i.length);for(let e=i.iter();!e.next().done;)e.lineBreak?this.lineBreak():this.append(e.value)}else if(Fn(r))this.readTextNode(r);else if(r.nodeName==`BR`)r.nextSibling&&this.lineBreak();else if(Pn(r)){(e?e.isBlock():Hn(r))&&!this.afterBreak&&this.lineBreak();let t=r.firstChild;if(t){if(t==n)break;r=t;continue}(e?e.breakAfter:Hn(r)&&!ga(r,n))&&this.lineBreak()}t=!0}return this}readTextNode(e){let t=e.nodeValue;for(let n of this.points)n.node==e&&(n.pos=this.text.length+Math.min(n.offset,t.length));for(let n=0,r=this.lineSeparator?null:/\r\n?|\n/g;;){let i=-1,a=1,o;if(this.lineSeparator?(i=t.indexOf(this.lineSeparator,n),a=this.lineSeparator.length):(o=r.exec(t))&&(i=o.index,a=o[0].length),this.append(t.slice(n,i<0?t.length:i)),i<0)break;if(this.lineBreak(),a>1)for(let t of this.points)t.node==e&&t.pos>this.text.length&&(t.pos-=a-1);n=i+a}}findPointBefore(e){let t=e.parentNode;for(let n of this.points)n.node==t&&t.childNodes[n.offset]==e&&(n.pos=this.text.length)}findPointAtEnd(e){for(let t of this.points)t.node==e&&t.offset==e.childNodes.length&&(t.pos=this.text.length)}findPointInside(e,t){for(let n of this.points)(Fn(e)?n.node==e:e.contains(n.node))&&(n.pos=this.text.length+(ha(e,n.node,n.offset)?t:0))}};function ha(e,t,n){for(;;){if(!t||n<Wn(t))return!1;if(t==e)return!0;n=Vn(t)+1,t=t.parentNode}}function ga(e,t){let n;for(let r=e.nextSibling;r&&e!=t;r=r.nextSibling){let t=G.get(e);if(!t?.isWidget())return!1;t&&(n||=[]).push(t)}if(n){for(let e of n)if(e.overrideDOMText?.length)return!1}return!0}var _a=class{constructor(e,t){this.node=e,this.offset=t,this.pos=-1}},va=class{constructor(e,t,n,r){this.typeOver=r,this.bounds=null,this.text=``,this.domChanged=t>-1;let{impreciseHead:i,impreciseAnchor:a}=e.docView,o=e.state.selection;if(e.state.readOnly&&t>-1)this.newSel=null;else if(t>-1&&(this.bounds=ya(e.docView.tile,t,n))){let t=i||a?[]:wa(e),n=new ma(t,e);this.bounds.startDOM?n.readRange(this.bounds.startDOM,!0,this.bounds.endDOM):e.contentDOM.firstChild&&n.readRange(e.contentDOM.firstChild,!1,this.bounds.endDOM),this.text=n.text,this.newSel=Ta(t,this.bounds.from)}else{let t=e.observer.selectionRange,n=i&&i.node==t.focusNode&&i.offset==t.focusOffset||!Ln(e.contentDOM,t.focusNode)?o.main.head:e.docView.posFromDOM(t.focusNode,t.focusOffset),r=a&&a.node==t.anchorNode&&a.offset==t.anchorOffset||!Ln(e.contentDOM,t.anchorNode)?o.main.anchor:e.docView.posFromDOM(t.anchorNode,t.anchorOffset),s=e.viewport;if((V.ios||V.chrome)&&n!=r&&Math.min(n,r)<=o.main.from&&Math.max(n,r)>=o.main.to&&(s.from>0||s.to<e.state.doc.length)){let t=Math.min(n,r),i=Math.max(n,r),a=s.from-t,o=s.to-i;a!=0&&a!=1&&t!=0||o!=0&&o!=-1&&i!=e.state.doc.length||(n=0,r=e.state.doc.length)}if(e.inputState.composing>-1&&o.ranges.length>1)this.newSel=o.replaceRange(P.range(r,n));else if(e.lineWrapping&&r==n&&!(o.main.empty&&o.main.head==n)&&e.inputState.lastTouchTime>Date.now()-100){let t=e.coordsAtPos(n,-1),r=0;t&&(r=e.inputState.lastTouchY<=t.bottom?-1:1),this.newSel=P.create([P.cursor(n,r)])}else this.newSel=P.single(r,n)}}};function ya(e,t,n){let r=null,i=null,a=(e,o)=>{for(let s=0;s<e.children.length&&!i;s++){let c=e.children[s],l=o+c.length;c.dom.parentNode==e.dom&&(l<t?r=c:o>n?i=c:(o<t||l>n)&&a(c,o)),o=l+c.breakAfter}};return a(e,0),{from:r?r.posAtEnd+r.breakAfter:0,to:i?i.posAtStart:e.length,startDOM:r?r.dom:null,endDOM:i?i.dom:null}}function ba(e,t){let n,{newSel:r}=t,{state:i}=e,a=i.selection.main,o=e.inputState.lastKeyTime>Date.now()-100?e.inputState.lastKeyCode:-1;if(t.bounds){let{from:e,to:r}=t.bounds,s=a.from,c=null;(o===8||V.android&&t.text.length<r-e)&&(s=a.to,c=`end`);let l=i.doc.sliceString(e,r,pa),u,d;!a.empty&&a.from>=e&&a.to<=r&&(t.typeOver||l!=t.text)&&l.slice(0,a.from-e)==t.text.slice(0,a.from-e)&&l.slice(a.to-e)==t.text.slice(u=t.text.length-(l.length-(a.to-e)))?n={from:a.from,to:a.to,insert:k.of(t.text.slice(a.from-e,u).split(pa))}:(d=Ca(l,t.text,s-e,c))&&(V.chrome&&o==13&&d.toB==d.from+2&&t.text.slice(d.from,d.toB)==`￿￿`&&d.toB--,n={from:e+d.from,to:e+d.toA,insert:k.of(t.text.slice(d.from,d.toB).split(pa))})}else r&&(!e.hasFocus&&i.facet(Jr)||Ea(r,a))&&(r=null);if(!n&&!r)return!1;if((V.mac||V.android)&&n&&n.from==n.to&&n.from==a.head-1&&/^\. ?$/.test(n.insert.toString())&&e.contentDOM.getAttribute(`autocorrect`)==`off`?(r&&n.insert.length==2&&(r=P.single(r.main.anchor-1,r.main.head-1)),n={from:n.from,to:n.to,insert:k.of([n.insert.toString().replace(`.`,` `)])}):i.doc.lineAt(a.from).to<a.to&&e.docView.lineHasWidget(a.to)&&e.inputState.insertingTextAt>Date.now()-50?n={from:a.from,to:a.to,insert:i.toText(e.inputState.insertingText)}:V.chrome&&n&&n.from==n.to&&n.from==a.head&&n.insert.toString()==`
 `&&e.lineWrapping&&(r&&=P.single(r.main.anchor-1,r.main.head-1),n={from:a.from,to:a.to,insert:k.of([` `])}),n)return xa(e,n,r,o);if(r&&!Ea(r,a)){let t=!1,n=`select`;return e.inputState.lastSelectionTime>Date.now()-50&&(e.inputState.lastSelectionOrigin==`select`&&(t=!0),n=e.inputState.lastSelectionOrigin,n==`select.pointer`&&(r=ca(i.facet(ii).map(t=>t(e)),r))),e.dispatch({selection:r,scrollIntoView:t,userEvent:n}),!0}return!1}function xa(e,t,n,r=-1){if(V.ios&&e.inputState.flushIOSKey(t))return!0;let i=e.state.selection.main;if(V.android&&(t.to==i.to&&(t.from==i.from||t.from==i.from-1&&e.state.sliceDoc(t.from,i.from)==` `)&&t.insert.length==1&&t.insert.lines==2&&ir(e.contentDOM,`Enter`,13)||(t.from==i.from-1&&t.to==i.to&&t.insert.length==0||r==8&&t.insert.length<t.to-t.from&&t.to>i.head)&&ir(e.contentDOM,`Backspace`,8)||t.from==i.from&&t.to==i.to+1&&t.insert.length==0&&ir(e.contentDOM,`Delete`,46)))return!0;let a=t.insert.toString();e.inputState.composing>=0&&e.inputState.composing++;let o,s=()=>o||=Sa(e,t,n);return e.state.facet(Lr).some(n=>n(e,t.from,t.to,a,s))||e.dispatch(s()),!0}function Sa(e,t,n){let r,i=e.state,a=i.selection.main,o=-1;if(t.from==t.to&&t.from<a.from||t.from>a.to){let n=t.from<a.from?-1:1,r=n<0?a.from:a.to,s=sa(i.facet(ii).map(t=>t(e)),r,n);t.from==s&&(o=s)}if(o>-1)r={changes:t,selection:P.cursor(t.from+t.insert.length,-1)};else if(t.from>=a.from&&t.to<=a.to&&t.to-t.from>=(a.to-a.from)/3&&(!n||n.main.empty&&n.main.from==t.from+t.insert.length)&&e.inputState.composing<0){let n=a.from<t.from?i.sliceDoc(a.from,t.from):``,o=a.to>t.to?i.sliceDoc(t.to,a.to):``;r=i.replaceSelection(e.state.toText(n+t.insert.sliceString(0,void 0,e.state.lineBreak)+o))}else{let o=i.changes(t),s=n&&n.main.to<=o.newLength?n.main:void 0;if(i.selection.ranges.length>1&&(e.inputState.composing>=0||e.inputState.compositionPendingChange)&&t.to<=a.to+10&&t.to>=a.to-10){let c=e.state.sliceDoc(t.from,t.to),l,u=n&&Wi(e,n.main.head);if(u){let e=t.insert.length-(t.to-t.from);l={from:u.from,to:u.to-e}}else l=e.state.doc.lineAt(a.head);let d=a.to-t.to;r=i.changeByRange(n=>{if(n.from==a.from&&n.to==a.to)return{changes:o,range:s||n.map(o)};let r=n.to-d,u=r-c.length;if(e.state.sliceDoc(u,r)!=c||r>=l.from&&u<=l.to)return{range:n};let f=i.changes({from:u,to:r,insert:t.insert}),p=n.to-a.to;return{changes:f,range:s?P.range(Math.max(0,s.anchor+p),Math.max(0,s.head+p)):n.map(f)}})}else r={changes:o,selection:s&&i.selection.replaceRange(s)}}let s=`input.type`;return(e.composing||e.inputState.compositionPendingChange&&e.inputState.compositionEndedAt>Date.now()-50)&&(e.inputState.compositionPendingChange=!1,s+=`.compose`,e.inputState.compositionFirstChange&&(s+=`.start`,e.inputState.compositionFirstChange=!1)),i.update(r,{userEvent:s,scrollIntoView:!0})}function Ca(e,t,n,r){let i=Math.min(e.length,t.length),a=0;for(;a<i&&e.charCodeAt(a)==t.charCodeAt(a);)a++;if(a==i&&e.length==t.length)return null;let o=e.length,s=t.length;for(;o>0&&s>0&&e.charCodeAt(o-1)==t.charCodeAt(s-1);)o--,s--;if(r==`end`){let e=Math.max(0,a-Math.min(o,s));n-=o+e-a}if(o<a&&e.length<t.length){let e=n<=a&&n>=o?a-n:0;a-=e,s=a+(s-o),o=a}else if(s<a){let e=n<=a&&n>=s?a-n:0;a-=e,o=a+(o-s),s=a}return{from:a,toA:o,toB:s}}function wa(e){let t=[];if(e.root.activeElement!=e.contentDOM)return t;let{anchorNode:n,anchorOffset:r,focusNode:i,focusOffset:a}=e.observer.selectionRange;return n&&(t.push(new _a(n,r)),(i!=n||a!=r)&&t.push(new _a(i,a))),t}function Ta(e,t){if(e.length==0)return null;let n=e[0].pos,r=e.length==2?e[1].pos:n;return n<0||r<0?null:n==r?P.create([P.cursor(r+t,-1)]):P.single(n+t,r+t)}function Ea(e,t){return t.head==e.main.head&&t.anchor==e.main.anchor}var Da=class{setSelectionOrigin(e){this.lastSelectionOrigin=e,this.lastSelectionTime=Date.now()}constructor(e){this.view=e,this.lastKeyCode=0,this.lastKeyTime=0,this.touchActive=!1,this.lastTouchTime=0,this.lastTouchX=0,this.lastTouchY=0,this.lastFocusTime=0,this.lastScrollTop=0,this.lastScrollLeft=0,this.lastWheelEvent=0,this.pendingIOSKey=void 0,this.lastIOSMomentumScroll=0,this.tabFocusMode=-1,this.lastSelectionOrigin=null,this.lastSelectionTime=0,this.lastContextMenu=0,this.scrollHandlers=[],this.handlers=Object.create(null),this.composing=-1,this.compositionFirstChange=null,this.compositionEndedAt=0,this.compositionPendingKey=!1,this.compositionPendingChange=!1,this.insertingText=``,this.insertingTextAt=0,this.mouseSelection=null,this.draggedContent=null,this.androidSelection=-1,this.androidSelectionNeedsFlush=!1,this.handleEvent=this.handleEvent.bind(this),this.notifiedFocused=e.hasFocus,V.safari&&e.contentDOM.addEventListener(`input`,()=>null),V.gecko&&fo(e.contentDOM.ownerDocument)}handleEvent(e){Va(this.view,e)&&!this.ignoreDuringComposition(e)&&(e.type==`keydown`&&this.keydown(e)||(this.view.updateState==0?this.runHandlers(e.type,e):Promise.resolve().then(()=>this.runHandlers(e.type,e))))}runHandlers(e,t){let n=this.handlers[e];if(n){for(let e of n.observers)e(this.view,t);for(let e of n.handlers){if(t.defaultPrevented)break;if(e(this.view,t)){t.preventDefault();break}}}}ensureHandlers(e){let t=Aa(e),n=this.handlers,r=this.view.contentDOM;for(let e in t)if(e!=`scroll`){let i=!t[e].handlers.length,a=n[e];a&&i!=!a.handlers.length&&(r.removeEventListener(e,this.handleEvent),a=null),a||r.addEventListener(e,this.handleEvent,{passive:i})}for(let e in n)e!=`scroll`&&!t[e]&&r.removeEventListener(e,this.handleEvent);this.handlers=t}keydown(e){if(this.lastKeyCode=e.keyCode,this.lastKeyTime=Date.now(),this.composing>=0&&e.isComposing===!1&&lo(this.view),e.keyCode==9&&this.tabFocusMode>-1&&(!this.tabFocusMode||Date.now()<=this.tabFocusMode))return!0;if(this.tabFocusMode>0&&e.keyCode!=27&&Na.indexOf(e.keyCode)<0&&(this.tabFocusMode=-1),V.android&&V.chrome&&!e.synthetic&&(e.keyCode==13||e.keyCode==8))return this.view.observer.delayAndroidKey(e.key,e.keyCode),!0;if(V.ios&&!e.synthetic&&!e.altKey&&!e.metaKey&&(ja.some(t=>t.keyCode==e.keyCode)&&!e.ctrlKey||Ma.indexOf(e.key)>-1&&e.ctrlKey)){let t={ctrlKey:e.ctrlKey,altKey:e.altKey,metaKey:e.metaKey,shiftKey:e.shiftKey};t.shiftKey&&V.ios&&!/^(off|none)$/.test(this.view.contentDOM.autocapitalize)&&Oa(this.view.win)&&(t.shiftKey=!1);let n=this.pendingIOSKey={key:e.key,keyCode:e.keyCode,mods:t};return setTimeout(()=>{this.pendingIOSKey==n&&this.flushIOSKey()},50),!0}return e.keyCode!=229&&this.view.observer.forceFlush(),!1}flushIOSKey(e){let t=this.pendingIOSKey;return!t||this.view.observer.pendingRecords().length||t.key==`Enter`&&e&&e.from<e.to&&/^\S+$/.test(e.insert.toString())?!1:(this.pendingIOSKey=void 0,ir(this.view.contentDOM,t.key,t.keyCode,t.mods))}ignoreDuringComposition(e){return!/^key/.test(e.type)||e.synthetic?!1:this.composing>0?!0:V.safari&&!V.ios&&this.compositionPendingKey&&Date.now()-this.compositionEndedAt<100?(this.compositionPendingKey=!1,!0):!1}startMouseSelection(e){this.mouseSelection&&this.mouseSelection.destroy(),this.mouseSelection=e}update(e){this.view.observer.update(e),this.mouseSelection&&this.mouseSelection.update(e),this.draggedContent&&e.docChanged&&(this.draggedContent=this.draggedContent.map(e.changes)),e.transactions.length&&(this.lastKeyCode=this.lastSelectionTime=0)}destroy(){this.mouseSelection&&this.mouseSelection.destroy()}selectionchange(){this.androidSelection>-1&&this.scheduleAndroidSelectionEnd()}startAndroidSelection(){this.scheduleAndroidSelectionEnd()}scheduleAndroidSelectionEnd(){this.view.win.clearTimeout(this.androidSelection),this.androidSelection=this.view.win.setTimeout(()=>this.endAndroidSelection(),1e3)}endAndroidSelection(){this.androidSelection>-1&&(this.view.win.clearTimeout(this.androidSelection),this.androidSelection=-1,this.androidSelectionNeedsFlush&&(this.androidSelectionNeedsFlush=!1,this.view.docView.updateSelection(!0)))}};function Oa(e){return e.visualViewport?e.visualViewport.height*e.visualViewport.scale/e.document.documentElement.clientHeight<.85:!1}function ka(e,t){return(n,r)=>{try{return t.call(e,r,n)}catch(e){qr(n.state,e)}}}function Aa(e){let t=Object.create(null);function n(e){return t[e]||(t[e]={observers:[],handlers:[]})}for(let t of e){let e=t.spec,r=e&&e.plugin.domEventHandlers,i=e&&e.plugin.domEventObservers;if(r)for(let e in r){let i=r[e];i&&n(e).handlers.push(ka(t.value,i))}if(i)for(let e in i){let r=i[e];r&&n(e).observers.push(ka(t.value,r))}}for(let e in Ha)n(e).handlers.push(Ha[e]);for(let e in Ua)n(e).observers.push(Ua[e]);return t}var ja=[{key:`Backspace`,keyCode:8,inputType:`deleteContentBackward`},{key:`Enter`,keyCode:13,inputType:`insertParagraph`},{key:`Enter`,keyCode:13,inputType:`insertLineBreak`},{key:`Delete`,keyCode:46,inputType:`deleteContentForward`}],Ma=`dthko`,Na=[16,17,18,20,91,92,224,225],Pa=6;function Fa(e){return Math.max(0,e)*.7+8}function Ia(e,t){return Math.max(Math.abs(e.clientX-t.clientX),Math.abs(e.clientY-t.clientY))}var La=class{constructor(e,t,n,r){this.view=e,this.startEvent=t,this.style=n,this.mustSelect=r,this.scrollSpeed={x:0,y:0},this.scrolling=-1,this.lastEvent=t,this.scrollParents=Xn(e.contentDOM),this.atoms=e.state.facet(ii).map(t=>t(e));let i=e.contentDOM.ownerDocument;i.addEventListener(`mousemove`,this.move=this.move.bind(this)),i.addEventListener(`mouseup`,this.up=this.up.bind(this)),this.extend=t.shiftKey,this.multiple=e.state.facet(R.allowMultipleSelections)&&Ra(e,t),this.dragging=Ba(e,t)&&$a(t)==1?null:!1}start(e){this.dragging===!1&&this.select(e)}move(e){if(e.buttons==0)return this.destroy();if(this.dragging||this.dragging==null&&Ia(this.startEvent,e)<10)return;this.select(this.lastEvent=e);let t=0,n=0,r=0,i=0,a=this.view.win.innerWidth,o=this.view.win.innerHeight;this.scrollParents.x&&({left:r,right:a}=this.scrollParents.x.getBoundingClientRect()),this.scrollParents.y&&({top:i,bottom:o}=this.scrollParents.y.getBoundingClientRect());let s=Kn({left:r,right:a,top:i,bottom:o},ui(this.view));e.clientX<=s.left+Pa?t=-Fa(s.left-e.clientX):e.clientX>=s.right-Pa&&(t=Fa(e.clientX-s.right)),e.clientY<=s.top+Pa?n=-Fa(s.top-e.clientY):e.clientY>=s.bottom-Pa&&(n=Fa(e.clientY-s.bottom)),this.setScrollSpeed(t,n)}up(e){this.dragging??this.select(this.lastEvent),this.dragging||e.preventDefault(),this.destroy()}destroy(){this.setScrollSpeed(0,0);let e=this.view.contentDOM.ownerDocument;e.removeEventListener(`mousemove`,this.move),e.removeEventListener(`mouseup`,this.up),this.view.inputState.mouseSelection=this.view.inputState.draggedContent=null}setScrollSpeed(e,t){this.scrollSpeed={x:e,y:t},e||t?this.scrolling<0&&(this.scrolling=setInterval(()=>this.scroll(),50)):this.scrolling>-1&&(clearInterval(this.scrolling),this.scrolling=-1)}scroll(){let{x:e,y:t}=this.scrollSpeed;e&&this.scrollParents.x&&(this.scrollParents.x.scrollLeft+=e,e=0),t&&this.scrollParents.y&&(this.scrollParents.y.scrollTop+=t,t=0),(e||t)&&this.view.win.scrollBy(e,t),this.dragging===!1&&this.select(this.lastEvent)}select(e){let{view:t}=this,n=ca(this.atoms,this.style.get(e,this.extend,this.multiple));(this.mustSelect||!n.eq(t.state.selection,this.dragging===!1))&&this.view.dispatch({selection:n,userEvent:`select.pointer`}),this.mustSelect=!1}update(e){e.transactions.some(e=>e.isUserEvent(`input.type`))?this.destroy():this.style.update(e)&&setTimeout(()=>this.select(this.lastEvent),20)}};function Ra(e,t){let n=e.state.facet(Mr);return n.length?n[0](t):V.mac?t.metaKey:t.ctrlKey}function za(e,t){let n=e.state.facet(Nr);return n.length?n[0](t):V.mac?!t.altKey:!t.ctrlKey}function Ba(e,t){let{main:n}=e.state.selection;if(n.empty)return!1;let r=In(e.root);if(!r||r.rangeCount==0)return!0;let i=r.getRangeAt(0).getClientRects();for(let e=0;e<i.length;e++){let n=i[e];if(n.left<=t.clientX&&n.right>=t.clientX&&n.top<=t.clientY&&n.bottom>=t.clientY)return!0}return!1}function Va(e,t){if(!t.bubbles)return!0;if(t.defaultPrevented)return!1;for(let n=t.target,r;n!=e.contentDOM;n=n.parentNode)if(!n||n.nodeType==11||(r=G.get(n))&&r.isWidget()&&!r.isHidden&&r.widget.ignoreEvent(t))return!1;return!0}var Ha=Object.create(null),Ua=Object.create(null),Wa=V.ie&&V.ie_version<15||V.ios&&V.webkit_version<604;function Ga(e){let t=e.dom.parentNode;if(!t)return;let n=t.appendChild(document.createElement(`textarea`));n.style.cssText=`position: fixed; left: -10000px; top: 10px`,n.focus(),setTimeout(()=>{e.focus(),n.remove(),qa(e,n.value)},50)}function Ka(e,t,n){for(let r of e.facet(t))n=r(n,e);return n}function qa(e,t){t=Ka(e.state,zr,t);let{state:n}=e,r,i=1,a=n.toText(t),o=a.lines==n.selection.ranges.length;if(ao!=null&&n.selection.ranges.every(e=>e.empty)&&ao==a.toString()){let e=-1;r=n.changeByRange(r=>{let s=n.doc.lineAt(r.from);if(s.from==e)return{range:r};e=s.from;let c=n.toText((o?a.line(i++).text:t)+n.lineBreak);return{changes:{from:s.from,insert:c},range:P.cursor(r.from+c.length,-1)}})}else r=o?n.changeByRange(e=>{let t=a.line(i++);return{changes:{from:e.from,to:e.to,insert:t.text},range:P.cursor(e.from+t.length,-1)}}):n.replaceSelection(a);e.dispatch(r,{userEvent:`input.paste`,scrollIntoView:!0})}Ua.scroll=e=>{let t=e.inputState;t.lastScrollTop=e.scrollDOM.scrollTop,t.lastScrollLeft=e.scrollDOM.scrollLeft,V.ios&&!t.touchActive&&(t.lastIOSMomentumScroll=Date.now())},Ua.wheel=Ua.mousewheel=e=>{e.inputState.lastWheelEvent=Date.now()},Ha.keydown=(e,t)=>(e.inputState.setSelectionOrigin(`select`),t.keyCode==27&&e.inputState.tabFocusMode!=0&&(e.inputState.tabFocusMode=Date.now()+2e3),!1),Ua.touchstart=(e,t)=>{let n=e.inputState,r=t.targetTouches[0];n.touchActive=!0,n.lastTouchTime=Date.now(),r&&(n.lastTouchX=r.clientX,n.lastTouchY=r.clientY),n.setSelectionOrigin(`select.pointer`)},Ua.touchmove=e=>{e.inputState.setSelectionOrigin(`select.pointer`)},Ua.touchend=Ua.touchcancel=(e,t)=>{e.inputState.touchActive=!1,V.chrome&&V.android&&t.type==`touchcancel`&&e.inputState.startAndroidSelection()},Ha.mousedown=(e,t)=>{if(e.observer.flush(),e.inputState.lastTouchTime>Date.now()-2e3)return!1;let n=null;for(let r of e.state.facet(Pr))if(n=r(e,t),n)break;if(!n&&t.button==0&&(n=eo(e,t)),n){let r=!e.hasFocus;e.inputState.startMouseSelection(new La(e,t,n,r)),r&&e.observer.ignore(()=>{tr(e.contentDOM);let t=e.root.activeElement;t&&!t.contains(e.contentDOM)&&t.blur()});let i=e.inputState.mouseSelection;if(i)return i.start(t),i.dragging===!1}else e.inputState.setSelectionOrigin(`select.pointer`);return!1};function Ja(e,t,n,r){if(r==1)return P.cursor(t,n);if(r==2)return ea(e.state,t,n);{let r=e.docView.lineAt(t,n),i=e.state.doc.lineAt(r?r.posAtEnd:t),a=r?r.posAtStart:i.from,o=r?r.posAtEnd:i.to;return o<e.state.doc.length&&o==i.to&&o++,P.undirectionalRange(a,o)}}var Ya=V.ie&&V.ie_version<=11,Xa=null,Za=0,Qa=0;function $a(e){if(!Ya)return e.detail;let t=Xa,n=Qa;return Xa=e,Qa=Date.now(),Za=!t||n>Date.now()-400&&Math.abs(t.clientX-e.clientX)<2&&Math.abs(t.clientY-e.clientY)<2?(Za+1)%3:1}function eo(e,t){let n=e.posAndSideAtCoords({x:t.clientX,y:t.clientY},!1),r=$a(t),i=e.state.selection;return{update(e){e.docChanged&&(n.pos=e.changes.mapPos(n.pos),i=i.map(e.changes))},get(t,a,o){let s=e.posAndSideAtCoords({x:t.clientX,y:t.clientY},!1),c,l=Ja(e,s.pos,s.assoc,r);if(n.pos!=s.pos&&!a){let t=Ja(e,n.pos,n.assoc,r),i=Math.min(t.from,l.from),a=Math.max(t.to,l.to);l=i<l.from?P.range(i,a,l.assoc):P.range(a,i,l.assoc)}return a?i.replaceRange(i.main.extend(l.from,l.to,l.assoc)):o&&r==1&&i.ranges.length>1&&(c=to(i,s.pos))?c:o?i.addRange(l):P.create([l])}}}function to(e,t){for(let n=0;n<e.ranges.length;n++){let{from:r,to:i}=e.ranges[n];if(r<=t&&i>=t)return P.create(e.ranges.slice(0,n).concat(e.ranges.slice(n+1)),e.mainIndex==n?0:e.mainIndex-+(e.mainIndex>n))}return null}Ha.dragstart=(e,t)=>{let{selection:{main:n}}=e.state;if(t.target.draggable){let r=e.docView.tile.nearest(t.target);if(r&&r.isWidget()){let e=r.posAtStart,t=e+r.length;(e>=n.to||t<=n.from)&&(n=P.undirectionalRange(e,t))}}let{inputState:r}=e;return r.mouseSelection&&(r.mouseSelection.dragging=!0),r.draggedContent=n,t.dataTransfer&&(t.dataTransfer.setData(`Text`,Ka(e.state,Br,e.state.sliceDoc(n.from,n.to))),t.dataTransfer.effectAllowed=`copyMove`),!1},Ha.dragend=e=>(e.inputState.draggedContent=null,!1);function no(e,t,n,r){if(n=Ka(e.state,zr,n),!n)return;let i=e.posAtCoords({x:t.clientX,y:t.clientY},!1),{draggedContent:a}=e.inputState,o=r&&a&&za(e,t)?{from:a.from,to:a.to}:null,s={from:i,insert:n},c=e.state.changes(o?[o,s]:s);e.focus(),e.dispatch({changes:c,selection:{anchor:c.mapPos(i,-1),head:c.mapPos(i,1)},userEvent:o?`move.drop`:`input.drop`}),e.inputState.draggedContent=null}Ha.drop=(e,t)=>{if(!t.dataTransfer)return!1;if(e.state.readOnly)return!0;let n=t.dataTransfer.files;if(n&&n.length){let r=Array(n.length),i=0,a=()=>{++i==n.length&&no(e,t,r.filter(e=>e!=null).join(e.state.lineBreak),!1)};for(let e=0;e<n.length;e++){let t=new FileReader;t.onerror=a,t.onload=()=>{/[\x00-\x08\x0e-\x1f]{2}/.test(t.result)||(r[e]=t.result),a()},t.readAsText(n[e])}return!0}{let n=t.dataTransfer.getData(`Text`);if(n)return no(e,t,n,!0),!0}return!1},Ha.paste=(e,t)=>{if(e.state.readOnly)return!0;e.observer.flush();let n=Wa?null:t.clipboardData;return n?(qa(e,n.getData(`text/plain`)||n.getData(`text/uri-list`)),!0):(Ga(e),!1)};function ro(e,t){let n=e.dom.parentNode;if(!n)return;let r=n.appendChild(document.createElement(`textarea`));r.style.cssText=`position: fixed; left: -10000px; top: 10px`,r.value=t,r.focus(),r.selectionEnd=t.length,r.selectionStart=0,setTimeout(()=>{r.remove(),e.focus()},50)}function io(e){let t=[],n=[],r=!1;for(let r of e.selection.ranges)r.empty||(t.push(e.sliceDoc(r.from,r.to)),n.push(r));if(!t.length){let i=-1;for(let{from:r}of e.selection.ranges){let a=e.doc.lineAt(r);a.number>i&&(t.push(a.text),n.push({from:a.from,to:Math.min(e.doc.length,a.to+1)})),i=a.number}r=!0}return{text:Ka(e,Br,t.join(e.lineBreak)),ranges:n,linewise:r}}var ao=null;Ha.copy=Ha.cut=(e,t)=>{if(!Rn(e.contentDOM,e.observer.selectionRange))return!1;let{text:n,ranges:r,linewise:i}=io(e.state);if(!n&&!i)return!1;ao=i?n:null,t.type==`cut`&&!e.state.readOnly&&e.dispatch({changes:r,scrollIntoView:!0,userEvent:`delete.cut`});let a=Wa?null:t.clipboardData;return a?(a.clearData(),a.setData(`text/plain`,n),!0):(ro(e,n),!1)};var oo=lt.define();function so(e,t){let n=[];for(let r of e.facet(Rr)){let i=r(e,t);i&&n.push(i)}return n.length?e.update({effects:n,annotations:oo.of(!0)}):null}function co(e){setTimeout(()=>{let t=e.hasFocus;if(t!=e.inputState.notifiedFocused){let n=so(e.state,t);n?e.dispatch(n):e.update([])}},10)}Ua.focus=e=>{e.inputState.lastFocusTime=Date.now(),!e.scrollDOM.scrollTop&&(e.inputState.lastScrollTop||e.inputState.lastScrollLeft)&&(e.scrollDOM.scrollTop=e.inputState.lastScrollTop,e.scrollDOM.scrollLeft=e.inputState.lastScrollLeft),co(e)},Ua.blur=e=>{e.observer.clearSelectionRange(),co(e)},Ua.compositionstart=Ua.compositionupdate=(e,t)=>{if(!e.observer.editContext&&(e.inputState.compositionFirstChange??(e.inputState.compositionFirstChange=!0),e.inputState.composing<0)){let{main:t}=e.state.selection;!t.empty&&e.lineBlockAt(t.from).from!=e.lineBlockAt(t.to).from&&!e.state.readOnly&&e.dispatch({changes:e.state.selection.ranges.filter(e=>!e.empty).map(e=>({from:e.from,to:e.to})),userEvent:`input`}),e.inputState.composing=0}};var lo=Ua.compositionend=e=>{e.observer.editContext||(e.inputState.composing=-1,e.inputState.compositionEndedAt=Date.now(),e.inputState.compositionPendingKey=!0,e.inputState.compositionPendingChange=e.observer.pendingRecords().length>0,e.inputState.compositionFirstChange=null,V.chrome&&V.android?e.observer.flushSoon():e.inputState.compositionPendingChange?Promise.resolve().then(()=>e.observer.flush()):setTimeout(()=>{e.inputState.composing<0&&e.docView.hasComposition&&e.update([])},50))};Ua.contextmenu=e=>{e.inputState.endAndroidSelection(),e.inputState.lastContextMenu=Date.now()},Ha.beforeinput=(e,t)=>{if(e.inputState.composing>=0&&t.isComposing===!1&&lo(e),(t.inputType==`insertText`||t.inputType==`insertCompositionText`)&&(e.inputState.insertingText=t.data,e.inputState.insertingTextAt=Date.now()),t.inputType==`insertReplacementText`&&e.observer.editContext){let n=t.dataTransfer?.getData(`text/plain`),r=t.getTargetRanges();if(n&&r.length){let t=r[0];return xa(e,{from:e.posAtDOM(t.startContainer,t.startOffset),to:e.posAtDOM(t.endContainer,t.endOffset),insert:e.state.toText(n)},null),!0}}let n;if(V.chrome&&V.android&&(n=ja.find(e=>e.inputType==t.inputType))&&(e.observer.delayAndroidKey(n.key,n.keyCode),n.key==`Backspace`||n.key==`Delete`)){let t=window.visualViewport?.height||0;setTimeout(()=>{(window.visualViewport?.height||0)>t+10&&e.hasFocus&&(e.contentDOM.blur(),e.focus())},100)}return V.ios&&t.inputType==`deleteContentForward`&&e.observer.flushSoon(),V.safari&&t.inputType==`insertText`&&e.inputState.composing>=0&&setTimeout(()=>Ua.compositionend(e,t),20),!1};var uo=new Set;function fo(e){uo.has(e)||(uo.add(e),e.addEventListener(`copy`,()=>{}),e.addEventListener(`cut`,()=>{}))}var po=[`pre-wrap`,`normal`,`pre-line`,`break-spaces`],mo=!1;function ho(){mo=!1}var go=class{constructor(e){this.lineWrapping=e,this.doc=k.empty,this.heightSamples={},this.lineHeight=14,this.charWidth=7,this.textHeight=14,this.lineLength=30}heightForGap(e,t){let n=this.doc.lineAt(t).number-this.doc.lineAt(e).number+1;return this.lineWrapping&&(n+=Math.max(0,Math.ceil((t-e-n*this.lineLength*.5)/this.lineLength))),this.lineHeight*n}heightForLine(e){return this.lineWrapping?(1+Math.max(0,Math.ceil((e-this.lineLength)/Math.max(1,this.lineLength-5))))*this.lineHeight:this.lineHeight}setDoc(e){return this.doc=e,this}mustRefreshForWrapping(e){return po.indexOf(e)>-1!=this.lineWrapping}mustRefreshForHeights(e){let t=!1;for(let n=0;n<e.length;n++){let r=e[n];r<0?n++:this.heightSamples[Math.floor(r*10)]||(t=!0,this.heightSamples[Math.floor(r*10)]=!0)}return t}refresh(e,t,n,r,i,a){let o=po.indexOf(e)>-1,s=Math.abs(t-this.lineHeight)>.3||this.lineWrapping!=o;if(this.lineWrapping=o,this.lineHeight=t,this.charWidth=n,this.textHeight=r,this.lineLength=i,s){this.heightSamples={};for(let e=0;e<a.length;e++){let t=a[e];t<0?e++:this.heightSamples[Math.floor(t*10)]=!0}}return s}},_o=class{constructor(e,t,n){this.from=e,this.heights=t,this.gaps=n,this.index=0}get more(){return this.index<this.heights.length}hasGap(e,t){if(this.gaps){for(let n of this.gaps)if(n.from<t&&n.to>e)return!0}return!1}},vo=class e{constructor(e,t,n,r,i){this.from=e,this.length=t,this.top=n,this.height=r,this._content=i}get type(){return typeof this._content==`number`?En.Text:Array.isArray(this._content)?this._content:this._content.type}get to(){return this.from+this.length}get bottom(){return this.top+this.height}get widget(){return this._content instanceof kn?this._content.widget:null}get widgetLineBreaks(){return typeof this._content==`number`?this._content:0}join(t){let n=(Array.isArray(this._content)?this._content:[this]).concat(Array.isArray(t._content)?t._content:[t]);return new e(this.from,this.length+t.length,this.top,this.height+t.height,n)}},K=(function(e){return e[e.ByPos=0]=`ByPos`,e[e.ByHeight=1]=`ByHeight`,e[e.ByPosNoHeight=2]=`ByPosNoHeight`,e})(K||={}),yo=.001,bo=class e{constructor(e,t,n=2){this.length=e,this.height=t,this.flags=n}get outdated(){return(this.flags&2)>0}set outdated(e){this.flags=(e?2:0)|this.flags&-3}setHeight(e){this.height!=e&&(Math.abs(this.height-e)>yo&&(mo=!0),this.height=e)}replace(t,n,r){return e.of(r)}decomposeLeft(e,t){t.push(this)}decomposeRight(e,t){t.push(this)}applyChanges(e,t,n,r){let i=this,a=n.doc;for(let o=r.length-1;o>=0;o--){let{fromA:s,toA:c,fromB:l,toB:u}=r[o],d=i.lineAt(s,K.ByPosNoHeight,n.setDoc(t),0,0),f=d.to>=c?d:i.lineAt(c,K.ByPosNoHeight,n,0,0);for(u+=f.to-c,c=f.to;o>0&&d.from<=r[o-1].toA;)s=r[o-1].fromA,l=r[o-1].fromB,o--,s<d.from&&(d=i.lineAt(s,K.ByPosNoHeight,n,0,0));l+=d.from-s,s=d.from;let p=ko.build(n.setDoc(a),e,l,u);i=xo(i,i.replace(s,c,p))}return i.updateHeight(n,0)}static empty(){return new wo(0,0,0)}static of(t){if(t.length==1)return t[0];let n=0,r=t.length,i=0,a=0;for(;;)if(n==r){if(i>a*2){let e=t[n-1];e.break?t.splice(--n,1,e.left,null,e.right):t.splice(--n,1,e.left,e.right),r+=1+e.break,i-=e.size}else if(a>i*2){let e=t[r];e.break?t.splice(r,1,e.left,null,e.right):t.splice(r,1,e.left,e.right),r+=2+e.break,a-=e.size}else break}else if(i<a){let e=t[n++];e&&(i+=e.size)}else{let e=t[--r];e&&(a+=e.size)}let o=!1;return t[n-1]==null?(o=!0,n--):t[n]??(o=!0,r++),new Eo(e.of(t.slice(0,n)),o,e.of(t.slice(r)))}};function xo(e,t){return e==t?e:(e.constructor!=t.constructor&&(mo=!0),t)}bo.prototype.size=1;var So=H.replace({}),Co=class extends bo{constructor(e,t,n){super(e,t),this.deco=n,this.spaceAbove=0}mainBlock(e,t){return new vo(t,this.length,e+this.spaceAbove,this.height-this.spaceAbove,this.deco||0)}blockAt(e,t,n,r){return this.spaceAbove&&e<n+this.spaceAbove?new vo(r,0,n,this.spaceAbove,So):this.mainBlock(n,r)}lineAt(e,t,n,r,i){let a=this.mainBlock(r,i);return this.spaceAbove?this.blockAt(0,n,r,i).join(a):a}forEachLine(e,t,n,r,i,a){e<=i+this.length&&t>=i&&a(this.lineAt(0,K.ByPos,n,r,i))}setMeasuredHeight(e){let t=e.heights[e.index++];t<0?(this.spaceAbove=-t,t=e.heights[e.index++]):this.spaceAbove=0,this.setHeight(t)}updateHeight(e,t=0,n=!1,r){return r&&r.from<=t&&r.more&&this.setMeasuredHeight(r),this.outdated=!1,this}toString(){return`block(${this.length})`}},wo=class e extends Co{constructor(e,t,n){super(e,t,null),this.collapsed=0,this.widgetHeight=0,this.breaks=0,this.spaceAbove=n}mainBlock(e,t){return new vo(t,this.length,e+this.spaceAbove,this.height-this.spaceAbove,this.breaks)}replace(t,n,r){let i=r[0];return r.length==1&&(i instanceof e||i instanceof To&&i.flags&4)&&Math.abs(this.length-i.length)<10?(i instanceof To?i=new e(i.length,this.height,this.spaceAbove):i.height=this.height,this.outdated||(i.outdated=!1),i):bo.of(r)}updateHeight(e,t=0,n=!1,r){let i=n||this.outdated;return r&&r.from<=t&&r.more&&(this.setMeasuredHeight(r),r.hasGap(t,t+this.length)&&(i=!0)),i&&(this.spaceAbove=0,this.setHeight(Math.max(this.widgetHeight,e.heightForLine(this.length-this.collapsed))+this.breaks*e.lineHeight)),this.outdated=!1,this}toString(){return`line(${this.length}${this.collapsed?-this.collapsed:``}${this.widgetHeight?`:`+this.widgetHeight:``})`}},To=class e extends bo{constructor(e){super(e,0)}heightMetrics(e,t){let n=e.doc.lineAt(t).number,r=e.doc.lineAt(t+this.length).number,i=r-n+1,a,o=0;if(e.lineWrapping){let t=Math.min(this.height,e.lineHeight*i);a=t/i,this.length>i+1&&(o=(this.height-t)/(this.length-i-1))}else a=this.height/i;return{firstLine:n,lastLine:r,perLine:a,perChar:o}}blockAt(e,t,n,r){let{firstLine:i,lastLine:a,perLine:o,perChar:s}=this.heightMetrics(t,r);if(t.lineWrapping){let i=r+(e<t.lineHeight?0:Math.round(Math.max(0,Math.min(1,(e-n)/this.height))*this.length)),a=t.doc.lineAt(i),c=o+a.length*s,l=Math.max(n,e-c/2);return new vo(a.from,a.length,l,c,0)}{let r=Math.max(0,Math.min(a-i,Math.floor((e-n)/o))),{from:s,length:c}=t.doc.line(i+r);return new vo(s,c,n+o*r,o,0)}}lineAt(e,t,n,r,i){if(t==K.ByHeight)return this.blockAt(e,n,r,i);if(t==K.ByPosNoHeight){let{from:t,to:r}=n.doc.lineAt(e);return new vo(t,r-t,0,0,0)}let{firstLine:a,perLine:o,perChar:s}=this.heightMetrics(n,i),c=n.doc.lineAt(e),l=o+c.length*s,u=c.number-a,d=r+o*u+s*(c.from-i-u);return new vo(c.from,c.length,Math.max(r,Math.min(d,r+this.height-l)),l,0)}forEachLine(e,t,n,r,i,a){e=Math.max(e,i),t=Math.min(t,i+this.length);let{firstLine:o,perLine:s,perChar:c}=this.heightMetrics(n,i);for(let l=e,u=r;l<=t;){let t=n.doc.lineAt(l);if(l==e){let n=t.number-o;u+=s*n+c*(e-i-n)}let r=s+c*t.length;a(new vo(t.from,t.length,u,r,0)),u+=r,l=t.to+1}}replace(t,n,r){let i=this.length-n;if(i>0){let t=r[r.length-1];t instanceof e?r[r.length-1]=new e(t.length+i):r.push(null,new e(i-1))}if(t>0){let n=r[0];n instanceof e?r[0]=new e(t+n.length):r.unshift(new e(t-1),null)}return bo.of(r)}decomposeLeft(t,n){n.push(new e(t-1),null)}decomposeRight(t,n){n.push(null,new e(this.length-t-1))}updateHeight(t,n=0,r=!1,i){let a=n+this.length;if(i&&i.from<=n+this.length&&i.more){let r=[],o=Math.max(n,i.from),s=-1;for(i.from>n&&r.push(new e(i.from-n-1).updateHeight(t,n));o<=a&&i.more;){let e=t.doc.lineAt(o).length;r.length&&r.push(null);let n=i.heights[i.index++],a=0;n<0&&(a=-n,n=i.heights[i.index++]),s==-1?s=n:Math.abs(n-s)>=yo&&(s=-2);let c=new wo(e,n,a);c.outdated=!1,r.push(c),o+=e+1}o<=a&&r.push(null,new e(a-o).updateHeight(t,o));let c=bo.of(r);return(s<0||Math.abs(c.height-this.height)>=yo||Math.abs(s-this.heightMetrics(t,n).perLine)>=yo)&&(mo=!0),xo(this,c)}return(r||this.outdated)&&(this.setHeight(t.heightForGap(n,n+this.length)),this.outdated=!1),this}toString(){return`gap(${this.length})`}},Eo=class extends bo{constructor(e,t,n){super(e.length+ +!!t+n.length,e.height+n.height,+!!t|(e.outdated||n.outdated?2:0)),this.left=e,this.right=n,this.size=e.size+n.size}get break(){return this.flags&1}blockAt(e,t,n,r){let i=n+this.left.height;return e<i?this.left.blockAt(e,t,n,r):this.right.blockAt(e,t,i,r+this.left.length+this.break)}lineAt(e,t,n,r,i){let a=r+this.left.height,o=i+this.left.length+this.break,s=t==K.ByHeight?e<a:e<o,c=s?this.left.lineAt(e,t,n,r,i):this.right.lineAt(e,t,n,a,o);if(this.break||(s?c.to<o:c.from>o))return c;let l=t==K.ByPosNoHeight?K.ByPosNoHeight:K.ByPos;return s?c.join(this.right.lineAt(o,l,n,a,o)):this.left.lineAt(o,l,n,r,i).join(c)}forEachLine(e,t,n,r,i,a){let o=r+this.left.height,s=i+this.left.length+this.break;if(this.break)e<s&&this.left.forEachLine(e,t,n,r,i,a),t>=s&&this.right.forEachLine(e,t,n,o,s,a);else{let c=this.lineAt(s,K.ByPos,n,r,i);e<c.from&&this.left.forEachLine(e,Math.min(t,c.from-1),n,r,i,a),c.to>=e&&c.from<=t&&a(c),t>c.to&&this.right.forEachLine(Math.max(e,c.to+1),t,n,o,s,a)}}replace(e,t,n){let r=this.left.length+this.break;if(t<r)return this.balanced(this.left.replace(e,t,n),this.right);if(e>this.left.length)return this.balanced(this.left,this.right.replace(e-r,t-r,n));let i=[];e>0&&this.decomposeLeft(e,i);let a=i.length;for(let e of n)i.push(e);if(e>0&&Do(i,a-1),t<this.length){let e=i.length;this.decomposeRight(t,i),Do(i,e)}return bo.of(i)}decomposeLeft(e,t){let n=this.left.length;if(e<=n)return this.left.decomposeLeft(e,t);t.push(this.left),this.break&&(n++,e>=n&&t.push(null)),e>n&&this.right.decomposeLeft(e-n,t)}decomposeRight(e,t){let n=this.left.length,r=n+this.break;if(e>=r)return this.right.decomposeRight(e-r,t);e<n&&this.left.decomposeRight(e,t),this.break&&e<r&&t.push(null),t.push(this.right)}balanced(e,t){return e.size>2*t.size||t.size>2*e.size?bo.of(this.break?[e,null,t]:[e,t]):(this.left=xo(this.left,e),this.right=xo(this.right,t),this.setHeight(e.height+t.height),this.outdated=e.outdated||t.outdated,this.size=e.size+t.size,this.length=e.length+this.break+t.length,this)}updateHeight(e,t=0,n=!1,r){let{left:i,right:a}=this,o=t+i.length+this.break,s=null;return r&&r.from<=t+i.length&&r.more?s=i=i.updateHeight(e,t,n,r):i.updateHeight(e,t,n),r&&r.from<=o+a.length&&r.more?s=a=a.updateHeight(e,o,n,r):a.updateHeight(e,o,n),s?this.balanced(i,a):(this.height=this.left.height+this.right.height,this.outdated=!1,this)}toString(){return this.left+(this.break?` `:`-`)+this.right}};function Do(e,t){let n,r;e[t]==null&&(n=e[t-1])instanceof To&&(r=e[t+1])instanceof To&&e.splice(t-1,3,new To(n.length+1+r.length))}var Oo=5,ko=class e{constructor(e,t){this.pos=e,this.oracle=t,this.nodes=[],this.lineStart=-1,this.lineEnd=-1,this.covering=null,this.writtenTo=e}get isCovered(){return this.covering&&this.nodes[this.nodes.length-1]==this.covering}span(e,t){if(this.lineStart>-1){let e=Math.min(t,this.lineEnd),n=this.nodes[this.nodes.length-1];n instanceof wo?n.length+=e-this.pos:(e>this.pos||!this.isCovered)&&this.nodes.push(new wo(e-this.pos,-1,0)),this.writtenTo=e,t>e&&(this.nodes.push(null),this.writtenTo++,this.lineStart=-1)}this.pos=t}point(e,t,n){if(e<t||n.heightRelevant){let r=n.widget?n.widget.estimatedHeight:0,i=n.widget?n.widget.lineBreaks:0;r<0&&(r=this.oracle.lineHeight);let a=t-e;n.block?this.addBlock(new Co(a,r,n)):(a||i||r>=Oo)&&this.addLineDeco(r,i,a)}else t>e&&this.span(e,t);this.lineEnd>-1&&this.lineEnd<this.pos&&(this.lineEnd=this.oracle.doc.lineAt(this.pos).to)}enterLine(){if(this.lineStart>-1)return;let{from:e,to:t}=this.oracle.doc.lineAt(this.pos);this.lineStart=e,this.lineEnd=t,this.writtenTo<e&&((this.writtenTo<e-1||this.nodes[this.nodes.length-1]==null)&&this.nodes.push(this.blankContent(this.writtenTo,e-1)),this.nodes.push(null)),this.pos>e&&this.nodes.push(new wo(this.pos-e,-1,0)),this.writtenTo=this.pos}blankContent(e,t){let n=new To(t-e);return this.oracle.doc.lineAt(e).to==t&&(n.flags|=4),n}ensureLine(){this.enterLine();let e=this.nodes.length?this.nodes[this.nodes.length-1]:null;if(e instanceof wo)return e;let t=new wo(0,-1,0);return this.nodes.push(t),t}addBlock(e){this.enterLine();let t=e.deco;t&&t.startSide>0&&!this.isCovered&&this.ensureLine(),this.nodes.push(e),this.writtenTo=this.pos+=e.length,t&&t.endSide>0&&(this.covering=e)}addLineDeco(e,t,n){let r=this.ensureLine();r.length+=n,r.collapsed+=n,r.widgetHeight=Math.max(r.widgetHeight,e),r.breaks+=t,this.writtenTo=this.pos+=n}finish(e){let t=this.nodes.length==0?null:this.nodes[this.nodes.length-1];this.lineStart>-1&&!(t instanceof wo)&&!this.isCovered?this.nodes.push(new wo(0,-1,0)):(this.writtenTo<this.pos||t==null)&&this.nodes.push(this.blankContent(this.writtenTo,this.pos));let n=e;for(let e of this.nodes)e instanceof wo&&e.updateHeight(this.oracle,n),n+=e?e.length:1;return this.nodes}static build(t,n,r,i){let a=new e(r,t);return z.spans(n,r,i,a,0),a.finish(r)}};function Ao(e,t,n){let r=new jo;return z.compare(e,t,n,r,0),r.changes}var jo=class{constructor(){this.changes=[]}compareRange(){}comparePoint(e,t,n,r){(e<t||n&&n.heightRelevant||r&&r.heightRelevant)&&Mn(e,t,this.changes,5)}};function Mo(e,t){let n=e.getBoundingClientRect(),r=e.ownerDocument,i=r.defaultView||window,a=Math.max(0,n.left),o=Math.min(i.innerWidth,n.right),s=Math.max(0,n.top),c=Math.min(i.innerHeight,n.bottom);for(let t=e.parentNode;t&&t!=r.body;)if(Pn(t)){let n=window.getComputedStyle(t);if((t.scrollHeight>t.clientHeight||t.scrollWidth>t.clientWidth)&&n.overflow!=`visible`){let n=t.getBoundingClientRect();a=Math.max(a,n.left),o=Math.min(o,n.right),s=Math.max(s,n.top),c=Math.min(t==e.parentNode?i.innerHeight:c,n.bottom)}t=n.position==`absolute`||n.position==`fixed`?t.offsetParent:t.parentNode}else if(t.nodeType==11)t=t.host;else break;return{left:a-n.left,right:Math.max(a,o)-n.left,top:s-(n.top+t),bottom:Math.max(s,c)-(n.top+t)}}function No(e){let t=e.getBoundingClientRect(),n=e.ownerDocument.defaultView||window;return t.left<n.innerWidth&&t.right>0&&t.top<n.innerHeight&&t.bottom>0}function Po(e,t){let n=e.getBoundingClientRect();return{left:0,right:n.right-n.left,top:t,bottom:n.bottom-(n.top+t)}}var Fo=class{constructor(e,t,n,r){this.from=e,this.to=t,this.size=n,this.displaySize=r}static same(e,t){if(e.length!=t.length)return!1;for(let n=0;n<e.length;n++){let r=e[n],i=t[n];if(r.from!=i.from||r.to!=i.to||r.size!=i.size)return!1}return!0}draw(e,t){return H.replace({widget:new Io(this.displaySize*(t?e.scaleY:e.scaleX),t)}).range(this.from,this.to)}},Io=class extends Tn{constructor(e,t){super(),this.size=e,this.vertical=t}eq(e){return e.size==this.size&&e.vertical==this.vertical}toDOM(){let e=document.createElement(`div`);return this.vertical?e.style.height=this.size+`px`:(e.style.width=this.size+`px`,e.style.height=`2px`,e.style.display=`inline-block`),e}get estimatedHeight(){return this.vertical?this.size:-1}},Lo=class{constructor(e,t){this.view=e,this.state=t,this.pixelViewport={left:0,right:window.innerWidth,top:0,bottom:0},this.inView=!0,this.paddingTop=0,this.paddingBottom=0,this.contentDOMWidth=0,this.contentDOMHeight=0,this.editorHeight=0,this.editorWidth=0,this.scaleX=1,this.scaleY=1,this.scrollOffset=0,this.scrolledToBottom=!1,this.scrollAnchorPos=0,this.scrollAnchorHeight=-1,this.scaler=Uo,this.scrollTarget=null,this.printing=!1,this.mustMeasureContent=!0,this.defaultTextDirection=U.LTR,this.visibleRanges=[],this.mustEnforceCursorAssoc=!1;let n=t.facet(ei).some(e=>typeof e!=`function`&&e.class==`cm-lineWrapping`);this.heightOracle=new go(n),this.stateDeco=Wo(t),this.heightMap=bo.empty().applyChanges(this.stateDeco,k.empty,this.heightOracle.setDoc(t.doc),[new fi(0,0,0,t.doc.length)]);for(let e=0;e<2&&(this.viewport=this.getViewport(0,null),this.updateForViewport());e++);this.updateViewportLines(),this.lineGaps=this.ensureLineGaps([]),this.lineGapDeco=H.set(this.lineGaps.map(e=>e.draw(this,n))),this.scrollParent=e.scrollDOM,this.computeVisibleRanges()}updateForViewport(){let e=[this.viewport],{main:t}=this.state.selection;for(let n=0;n<=1;n++){let r=n?t.head:t.anchor;if(!e.some(({from:e,to:t})=>r>=e&&r<=t)){let{from:t,to:n}=this.lineBlockAt(r);e.push(new Ro(t,n))}}return this.viewports=e.sort((e,t)=>e.from-t.from),this.updateScaler()}updateScaler(){let e=this.scaler;return this.scaler=this.heightMap.height<=7e6?Uo:Go.get(this.heightOracle,this.heightMap,this.viewports),e.eq(this.scaler)?0:2}updateViewportLines(){this.viewportLines=[],this.heightMap.forEachLine(this.viewport.from,this.viewport.to,this.heightOracle.setDoc(this.state.doc),0,0,e=>{this.viewportLines.push(Ko(e,this.scaler))})}update(e,t=null){this.state=e.state;let n=this.stateDeco;this.stateDeco=Wo(this.state);let r=e.changedRanges,i=fi.extendWithRanges(r,Ao(n,this.stateDeco,e?e.changes:ke.empty(this.state.doc.length))),a=this.heightMap.height,o=this.scrolledToBottom?null:this.scrollAnchorAt(this.scrollOffset);ho(),this.heightMap=this.heightMap.applyChanges(this.stateDeco,e.startState.doc,this.heightOracle.setDoc(this.state.doc),i),(this.heightMap.height!=a||mo)&&(e.flags|=2),o?(this.scrollAnchorPos=e.changes.mapPos(o.from,-1),this.scrollAnchorHeight=o.top):(this.scrollAnchorPos=-1,this.scrollAnchorHeight=a);let s=i.length?this.mapViewport(this.viewport,e.changes):this.viewport;(t&&(t.range.head<s.from||t.range.head>s.to)||!this.viewportIsAppropriate(s))&&(s=this.getViewport(0,t));let c=s.from!=this.viewport.from||s.to!=this.viewport.to;this.viewport=s,e.flags|=this.updateForViewport(),(c||!e.changes.empty||e.flags&2)&&this.updateViewportLines(),(this.lineGaps.length||this.viewport.to-this.viewport.from>4e3)&&this.updateLineGaps(this.ensureLineGaps(this.mapLineGaps(this.lineGaps,e.changes))),e.flags|=this.computeVisibleRanges(e.changes),t&&(this.scrollTarget=t),!this.mustEnforceCursorAssoc&&(e.selectionSet||e.focusChanged)&&e.view.lineWrapping&&e.state.selection.main.empty&&e.state.selection.main.assoc&&!e.state.facet(Hr)&&(this.mustEnforceCursorAssoc=!0)}measure(){let{view:e}=this,t=e.contentDOM,n=window.getComputedStyle(t),r=this.heightOracle,i=n.whiteSpace;this.defaultTextDirection=n.direction==`rtl`?U.RTL:U.LTR;let a=this.heightOracle.mustRefreshForWrapping(i)||this.mustMeasureContent===`refresh`,o=t.getBoundingClientRect(),s=a||this.mustMeasureContent||this.contentDOMHeight!=o.height;this.contentDOMHeight=o.height,this.mustMeasureContent=!1;let c=0,l=0;if(o.width&&o.height){let{scaleX:e,scaleY:n}=Jn(t,o);(e>.005&&Math.abs(this.scaleX-e)>.005||n>.005&&Math.abs(this.scaleY-n)>.005)&&(this.scaleX=e,this.scaleY=n,c|=16,a=s=!0)}let u=(parseInt(n.paddingTop)||0)*this.scaleY,d=(parseInt(n.paddingBottom)||0)*this.scaleY;(this.paddingTop!=u||this.paddingBottom!=d)&&(this.paddingTop=u,this.paddingBottom=d,c|=18),this.editorWidth!=e.scrollDOM.clientWidth&&(r.lineWrapping&&(s=!0),this.editorWidth=e.scrollDOM.clientWidth,c|=16);let f=Xn(this.view.contentDOM,!1).y;f!=this.scrollParent&&(this.scrollParent=f,this.scrollAnchorHeight=-1,this.scrollOffset=0);let p=this.getScrollOffset();this.scrollOffset!=p&&(this.scrollAnchorHeight=-1,this.scrollOffset=p),this.scrolledToBottom=sr(this.scrollParent||e.win);let m=(this.printing?Po:Mo)(t,this.paddingTop),h=m.top-this.pixelViewport.top,g=m.bottom-this.pixelViewport.bottom;this.pixelViewport=m;let _=this.pixelViewport.bottom>this.pixelViewport.top&&this.pixelViewport.right>this.pixelViewport.left;if(_!=this.inView&&(this.inView=_,_&&(s=!0)),!this.inView&&!this.scrollTarget&&!No(e.dom))return 0;let v=o.width,y=this.contentDOMWidth;if((y!=v||this.editorHeight!=e.scrollDOM.clientHeight)&&(this.contentDOMWidth=o.width,this.editorHeight=e.scrollDOM.clientHeight,c|=16),s){let t=e.docView.measureVisibleLineHeights(this.viewport);if(r.mustRefreshForHeights(t)&&(a=!0),a||r.lineWrapping&&Math.abs(v-y)>r.charWidth){let{lineHeight:n,charWidth:o,textHeight:s}=e.docView.measureTextSize();a=n>0&&r.refresh(i,n,o,s,Math.max(5,v/o),t),a&&(e.docView.minWidth=0,c|=16)}h>0&&g>0?l=Math.max(h,g):h<0&&g<0&&(l=Math.min(h,g)),ho();for(let n of this.viewports){let i=n.from==this.viewport.from?t:e.docView.measureVisibleLineHeights(n),o=this.lineGaps.length&&this.heightOracle.lineWrapping?this.lineGaps:null;this.heightMap=(a?bo.empty().applyChanges(this.stateDeco,k.empty,this.heightOracle,[new fi(0,0,0,e.state.doc.length)]):this.heightMap).updateHeight(r,0,a,new _o(n.from,i,o))}mo&&(c|=2)}let b=!this.viewportIsAppropriate(this.viewport,l)||this.scrollTarget&&(this.scrollTarget.range.head<this.viewport.from||this.scrollTarget.range.head>this.viewport.to);return b&&(c&2&&(c|=this.updateScaler()),this.viewport=this.getViewport(l,this.scrollTarget),c|=this.updateForViewport()),(c&2||b)&&this.updateViewportLines(),(this.lineGaps.length||this.viewport.to-this.viewport.from>4e3)&&this.updateLineGaps(this.ensureLineGaps(a?[]:this.lineGaps,e)),c|=this.computeVisibleRanges(),this.mustEnforceCursorAssoc&&(this.mustEnforceCursorAssoc=!1,e.docView.enforceCursorAssoc()),c}setMustMeasure(){this.mustMeasureContent||=!0}get visibleTop(){return this.scaler.fromDOM(this.pixelViewport.top)}get visibleBottom(){return this.scaler.fromDOM(this.pixelViewport.bottom)}getViewport(e,t){let n=.5-Math.max(-.5,Math.min(.5,e/1e3/2)),r=this.heightMap,i=this.heightOracle,{visibleTop:a,visibleBottom:o}=this,s=new Ro(r.lineAt(a-n*1e3,K.ByHeight,i,0,0).from,r.lineAt(o+(1-n)*1e3,K.ByHeight,i,0,0).to);if(t){let{head:e}=t.range;if(e<s.from||e>s.to){let n=Math.min(this.editorHeight,this.pixelViewport.bottom-this.pixelViewport.top),a=r.lineAt(e,K.ByPos,i,0,0),o;o=t.y==`center`?(a.top+a.bottom)/2-n/2:t.y==`start`||t.y==`nearest`&&e<s.from?a.top:a.bottom-n,s=new Ro(r.lineAt(o-500,K.ByHeight,i,0,0).from,r.lineAt(o+n+500,K.ByHeight,i,0,0).to)}}return s}mapViewport(e,t){let n=t.mapPos(e.from,-1),r=t.mapPos(e.to,1);return new Ro(this.heightMap.lineAt(n,K.ByPos,this.heightOracle,0,0).from,this.heightMap.lineAt(r,K.ByPos,this.heightOracle,0,0).to)}viewportIsAppropriate({from:e,to:t},n=0){if(!this.inView)return!0;let{top:r}=this.heightMap.lineAt(e,K.ByPos,this.heightOracle,0,0),{bottom:i}=this.heightMap.lineAt(t,K.ByPos,this.heightOracle,0,0),{visibleTop:a,visibleBottom:o}=this;return(e==0||r<=a-Math.max(10,Math.min(-n,250)))&&(t==this.state.doc.length||i>=o+Math.max(10,Math.min(n,250)))&&r>a-2e3&&i<o+2e3}mapLineGaps(e,t){if(!e.length||t.empty)return e;let n=[];for(let r of e)t.touchesRange(r.from,r.to)||n.push(new Fo(t.mapPos(r.from),t.mapPos(r.to),r.size,r.displaySize));return n}ensureLineGaps(e,t){let n=this.heightOracle.lineWrapping,r=n?1e4:2e3,i=r>>1,a=r<<1;if(this.defaultTextDirection!=U.LTR&&!n)return[];let o=[],s=(r,a,c,l)=>{if(a-r<i)return;let u=this.state.selection.main,d=[u.from];u.empty||d.push(u.to);for(let e of d)if(e>r&&e<a){s(r,e-10,c,l),s(e+10,a,c,l);return}let f=Ho(e,e=>e.from>=c.from&&e.to<=c.to&&Math.abs(e.from-r)<i&&Math.abs(e.to-a)<i&&!d.some(t=>e.from<t&&e.to>t));if(!f){if(a<c.to&&t&&n&&t.visibleRanges.some(e=>e.from<=a&&e.to>=a)){let e=t.moveToLineBoundary(P.cursor(a),!1,!0).head;e>r&&(a=e)}let e=this.gapSize(c,r,a,l);f=new Fo(r,a,e,n||e<2e6?e:2e6)}o.push(f)},c=t=>{if(t.length<a||t.type!=En.Text)return;let i=zo(t.from,t.to,this.stateDeco);if(i.total<a)return;let o=this.scrollTarget?this.scrollTarget.range.head:null,c,l;if(n){let e=r/this.heightOracle.lineLength*this.heightOracle.lineHeight,n,a;if(o!=null){let r=Vo(i,o),s=((this.visibleBottom-this.visibleTop)/2+e)/t.height;n=r-s,a=r+s}else n=(this.visibleTop-t.top-e)/t.height,a=(this.visibleBottom-t.top+e)/t.height;c=Bo(i,n),l=Bo(i,a)}else{let n=i.total*this.heightOracle.charWidth,a=r*this.heightOracle.charWidth,s=0;if(n>2e6)for(let n of e)n.from>=t.from&&n.from<t.to&&n.size!=n.displaySize&&n.from*this.heightOracle.charWidth+s<this.pixelViewport.left&&(s=n.size-n.displaySize);let u=this.pixelViewport.left+s,d=this.pixelViewport.right+s,f,p;if(o!=null){let e=Vo(i,o),t=((d-u)/2+a)/n;f=e-t,p=e+t}else f=(u-a)/n,p=(d+a)/n;c=Bo(i,f),l=Bo(i,p)}c>t.from&&s(t.from,c,t,i),l<t.to&&s(l,t.to,t,i)};for(let e of this.viewportLines)Array.isArray(e.type)?e.type.forEach(c):c(e);return o}gapSize(e,t,n,r){let i=Vo(r,n)-Vo(r,t);return this.heightOracle.lineWrapping?e.height*i:r.total*this.heightOracle.charWidth*i}updateLineGaps(e){Fo.same(e,this.lineGaps)||(this.lineGaps=e,this.lineGapDeco=H.set(e.map(e=>e.draw(this,this.heightOracle.lineWrapping))))}computeVisibleRanges(e){let t=this.stateDeco;this.lineGaps.length&&(t=t.concat(this.lineGapDeco));let n=[];z.spans(t,this.viewport.from,this.viewport.to,{span(e,t){n.push({from:e,to:t})},point(){}},20);let r=0;if(n.length!=this.visibleRanges.length)r=12;else for(let t=0;t<n.length&&!(r&8);t++){let i=this.visibleRanges[t],a=n[t];(i.from!=a.from||i.to!=a.to)&&(r|=4,e&&e.mapPos(i.from,-1)==a.from&&e.mapPos(i.to,1)==a.to||(r|=8))}return this.visibleRanges=n,r}lineBlockAt(e){return e>=this.viewport.from&&e<=this.viewport.to&&this.viewportLines.find(t=>t.from<=e&&t.to>=e)||Ko(this.heightMap.lineAt(e,K.ByPos,this.heightOracle,0,0),this.scaler)}lineBlockAtHeight(e){return e>=this.viewportLines[0].top&&e<=this.viewportLines[this.viewportLines.length-1].bottom&&this.viewportLines.find(t=>t.top<=e&&t.bottom>=e)||Ko(this.heightMap.lineAt(this.scaler.fromDOM(e),K.ByHeight,this.heightOracle,0,0),this.scaler)}getScrollOffset(){return this.scrollParent==this.view.scrollDOM?this.scrollParent.scrollTop*this.scaleY:(this.scrollParent?this.scrollParent.getBoundingClientRect().top:0)-this.view.contentDOM.getBoundingClientRect().top}scrollAnchorAt(e){let t=this.lineBlockAtHeight(e+12-this.paddingTop);return t.from>=this.viewport.from||this.viewportLines[0].top-e>200?t:this.viewportLines[0]}elementAtHeight(e){return Ko(this.heightMap.blockAt(this.scaler.fromDOM(e),this.heightOracle,0,0),this.scaler)}get docHeight(){return this.scaler.toDOM(this.heightMap.height)}get contentHeight(){return this.docHeight+this.paddingTop+this.paddingBottom}},Ro=class{constructor(e,t){this.from=e,this.to=t}};function zo(e,t,n){let r=[],i=e,a=0;return z.spans(n,e,t,{span(){},point(e,t){e>i&&(r.push({from:i,to:e}),a+=e-i),i=t}},20),i<t&&(r.push({from:i,to:t}),a+=t-i),{total:a,ranges:r}}function Bo({total:e,ranges:t},n){if(n<=0)return t[0].from;if(n>=1)return t[t.length-1].to;let r=Math.floor(e*n);for(let e=0;;e++){let{from:n,to:i}=t[e],a=i-n;if(r<=a)return n+r;r-=a}}function Vo(e,t){let n=0;for(let{from:r,to:i}of e.ranges){if(t<=i){n+=t-r;break}n+=i-r}return n/e.total}function Ho(e,t){for(let n of e)if(t(n))return n}var Uo={toDOM(e){return e},fromDOM(e){return e},scale:1,eq(e){return e==this}};function Wo(e){let t=e.facet(ti).filter(e=>typeof e!=`function`),n=e.facet(ri).filter(e=>typeof e!=`function`);return n.length&&t.push(z.join(n)),t}var Go=class e{constructor(e,t){this.scale=e,this.viewports=t}static get(t,n,r){let i=0,a=0,o=0,s=r.map(({from:e,to:r})=>{let a=n.lineAt(e,K.ByPos,t,0,0).top,o=n.lineAt(r,K.ByPos,t,0,0).bottom;return i+=o-a,{from:e,to:r,top:a,bottom:o,domTop:0,domBottom:0}});if(n.height-i<10)return Uo;let c=(7e6-i)/(n.height-i);for(let e of s)e.domTop=o+(e.top-a)*c,o=e.domBottom=e.domTop+(e.bottom-e.top),a=e.bottom;return new e(c,s)}toDOM(e){for(let t=0,n=0,r=0;;t++){let i=t<this.viewports.length?this.viewports[t]:null;if(!i||e<i.top)return r+(e-n)*this.scale;if(e<=i.bottom)return i.domTop+(e-i.top);n=i.bottom,r=i.domBottom}}fromDOM(e){for(let t=0,n=0,r=0;;t++){let i=t<this.viewports.length?this.viewports[t]:null;if(!i||e<i.domTop)return n+(e-r)/this.scale;if(e<=i.domBottom)return i.top+(e-i.domTop);n=i.bottom,r=i.domBottom}}eq(t){return t instanceof e&&this.scale==t.scale&&this.viewports.length==t.viewports.length&&this.viewports.every((e,n)=>e.from==t.viewports[n].from&&e.to==t.viewports[n].to)}};function Ko(e,t){if(t.scale==1)return e;let n=t.toDOM(e.top),r=t.toDOM(e.bottom);return new vo(e.from,e.length,n,r-n,Array.isArray(e._content)?e._content.map(e=>Ko(e,t)):e._content)}var qo=F.define({combine:e=>e.join(` `)}),Jo=F.define({combine:e=>e.indexOf(!0)>-1}),Yo=Xt.newName(),Xo=Xt.newName(),Zo=Xt.newName(),Qo={"&light":`.`+Xo,"&dark":`.`+Zo};function $o(e,t,n){return new Xt(t,{finish(t){return/&/.test(t)?t.replace(/&\w*/,t=>{if(t==`&`)return e;if(!n||!n[t])throw RangeError(`Unsupported selector: ${t}`);return n[t]}):e+` `+t}})}var es=$o(`.`+Yo,{"&":{position:`relative !important`,boxSizing:`border-box`,"&.cm-focused":{outline:`1px dotted #212121`},display:`flex !important`,flexDirection:`column`},".cm-scroller":{display:`flex !important`,alignItems:`flex-start !important`,fontFamily:`monospace`,lineHeight:1.4,height:`100%`,overflowX:`auto`,position:`relative`,zIndex:0,overflowAnchor:`none`},".cm-content":{margin:0,flexGrow:2,flexShrink:0,display:`block`,whiteSpace:`pre`,wordWrap:`normal`,boxSizing:`border-box`,minHeight:`100%`,padding:`4px 0`,outline:`none`,"&[contenteditable=true]":{WebkitUserModify:`read-write-plaintext-only`}},".cm-lineWrapping":{whiteSpace_fallback:`pre-wrap`,whiteSpace:`break-spaces`,wordBreak:`break-word`,overflowWrap:`anywhere`,flexShrink:1},"&light .cm-content":{caretColor:`black`},"&dark .cm-content":{caretColor:`white`},".cm-line":{display:`block`,padding:`0 2px 0 6px`},".cm-layer":{userSelect:`none`,position:`absolute`,left:0,top:0,contain:`size style`,"& > *":{position:`absolute`}},"&light .cm-selectionBackground":{background:`#d9d9d9`},"&dark .cm-selectionBackground":{background:`#222`},"&light.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground":{background:`#d7d4f0`},"&dark.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground":{background:`#233`},".cm-cursorLayer":{pointerEvents:`none`},"&.cm-focused > .cm-scroller > .cm-cursorLayer":{animation:`steps(1) cm-blink 1.2s infinite`},"@keyframes cm-blink":{"0%":{},"50%":{opacity:0},"100%":{}},"@keyframes cm-blink2":{"0%":{},"50%":{opacity:0},"100%":{}},".cm-cursor, .cm-dropCursor":{borderLeft:`1.2px solid black`,marginLeft:`-0.6px`,pointerEvents:`none`},".cm-cursor":{display:`none`},"&dark .cm-cursor":{borderLeftColor:`#ddd`},".cm-selectionHandle":{backgroundColor:`currentColor`,width:`1.5px`},".cm-selectionHandle-start::before, .cm-selectionHandle-end::before":{content:`""`,backgroundColor:`inherit`,borderRadius:`50%`,width:`8px`,height:`8px`,position:`absolute`,left:`-3.25px`},".cm-selectionHandle-start::before":{top:`-8px`},".cm-selectionHandle-end::before":{bottom:`-8px`},".cm-dropCursor":{position:`absolute`},"&.cm-focused > .cm-scroller > .cm-cursorLayer .cm-cursor":{display:`block`},".cm-iso":{unicodeBidi:`isolate`},".cm-announced":{position:`fixed`,top:`-10000px`},"@media print":{".cm-announced":{display:`none`}},"&light .cm-activeLine":{backgroundColor:`#cceeff44`},"&dark .cm-activeLine":{backgroundColor:`#99eeff33`},"&light .cm-specialChar":{color:`red`},"&dark .cm-specialChar":{color:`#f78`},".cm-gutters":{flexShrink:0,display:`flex`,height:`100%`,boxSizing:`border-box`,zIndex:200},".cm-gutters-before":{insetInlineStart:0},".cm-gutters-after":{insetInlineEnd:0},"&light .cm-gutters":{backgroundColor:`#f5f5f5`,color:`#6c6c6c`,border:`0px solid #ddd`,"&.cm-gutters-before":{borderRightWidth:`1px`},"&.cm-gutters-after":{borderLeftWidth:`1px`}},"&dark .cm-gutters":{backgroundColor:`#333338`,color:`#ccc`},".cm-gutter":{display:`flex !important`,flexDirection:`column`,flexShrink:0,boxSizing:`border-box`,minHeight:`100%`,overflow:`hidden`},".cm-gutterElement":{boxSizing:`border-box`},".cm-lineNumbers .cm-gutterElement":{padding:`0 3px 0 5px`,minWidth:`20px`,textAlign:`right`,whiteSpace:`nowrap`},"&light .cm-activeLineGutter":{backgroundColor:`#e2f2ff`},"&dark .cm-activeLineGutter":{backgroundColor:`#222227`},".cm-panels":{boxSizing:`border-box`,position:`sticky`,left:0,right:0,zIndex:300},"&light .cm-panels":{backgroundColor:`#f5f5f5`,color:`black`},".cm-panels-top":{top:`0`},".cm-panels-bottom":{bottom:`0`},"&light .cm-panels-top":{borderBottom:`1px solid #ddd`},"&light .cm-panels-bottom":{borderTop:`1px solid #ddd`},"&dark .cm-panels":{backgroundColor:`#333338`,color:`white`},".cm-dialog":{padding:`2px 19px 4px 6px`,position:`relative`,"& label":{fontSize:`80%`}},".cm-dialog-close":{position:`absolute`,top:`3px`,right:`4px`,backgroundColor:`inherit`,border:`none`,font:`inherit`,fontSize:`14px`,padding:`0`},".cm-tab":{display:`inline-block`,overflow:`hidden`,verticalAlign:`bottom`},".cm-widgetBuffer":{verticalAlign:`baseline`,height:`1em`,width:0,display:`inline`},".cm-placeholder":{color:`#888`,display:`inline-block`,verticalAlign:`top`,userSelect:`none`},".cm-highlightSpace":{background:`radial-gradient(circle at 50% 55%, #aaa 20%, transparent 0) no-repeat`,backgroundSize:`.4em`,backgroundPosition:`calc(min(50%, 0px)) center`},".cm-highlightTab":{backgroundImage:`url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="20"><path stroke="%23888" stroke-width="1" fill="none" d="M1 10H196L190 5M190 15L196 10M197 4L197 16"/></svg>')`,backgroundSize:`auto 100%`,backgroundPosition:`right 90%`,backgroundRepeat:`no-repeat`},".cm-trailingSpace":{backgroundColor:`#ff332255`},".cm-button":{verticalAlign:`middle`,color:`inherit`,fontSize:`70%`,padding:`.2em 1em`,borderRadius:`1px`},"&light .cm-button":{backgroundImage:`linear-gradient(#eff1f5, #d9d9df)`,border:`1px solid #888`,"&:active":{backgroundImage:`linear-gradient(#b4b4b4, #d0d3d6)`}},"&dark .cm-button":{backgroundImage:`linear-gradient(#393939, #111)`,border:`1px solid #888`,"&:active":{backgroundImage:`linear-gradient(#111, #333)`}},".cm-textfield":{verticalAlign:`middle`,color:`inherit`,fontSize:`70%`,border:`1px solid silver`,padding:`.2em .5em`},"&light .cm-textfield":{backgroundColor:`white`},"&dark .cm-textfield":{border:`1px solid #555`,backgroundColor:`inherit`}},Qo),ts={childList:!0,characterData:!0,subtree:!0,attributes:!0,characterDataOldValue:!0},ns=V.ie&&V.ie_version<=11,rs=class{constructor(e){this.view=e,this.active=!1,this.editContext=null,this.selectionRange=new Zn,this.selectionChanged=!1,this.delayedFlush=-1,this.resizeTimeout=-1,this.queue=[],this.delayedAndroidKey=null,this.flushingAndroidKey=-1,this.lastChange=0,this.scrollTargets=[],this.intersection=null,this.resizeScroll=null,this.intersecting=!1,this.gapIntersection=null,this.gaps=[],this.printQuery=null,this.parentCheck=-1,this.dom=e.contentDOM,this.observer=new MutationObserver(t=>{for(let e of t)this.queue.push(e);(V.ie&&V.ie_version<=11||V.ios&&e.composing)&&t.some(e=>e.type==`childList`&&e.removedNodes.length||e.type==`characterData`&&e.oldValue.length>e.target.nodeValue.length)||V.ios&&t.some(e=>e.type==`childList`&&Array.prototype.some.call(e.addedNodes,Hn))?this.flushSoon():this.flush()}),window.EditContext&&V.android&&e.constructor.EDIT_CONTEXT!==!1&&!(V.chrome&&V.chrome_version<126)&&(this.editContext=new ss(e),e.state.facet(Jr)&&(e.contentDOM.editContext=this.editContext.editContext)),ns&&(this.onCharData=e=>{this.queue.push({target:e.target,type:`characterData`,oldValue:e.prevValue}),this.flushSoon()}),this.onSelectionChange=this.onSelectionChange.bind(this),this.onResize=this.onResize.bind(this),this.onPrint=this.onPrint.bind(this),this.onScroll=this.onScroll.bind(this),window.matchMedia&&(this.printQuery=window.matchMedia(`print`)),typeof ResizeObserver==`function`&&(this.resizeScroll=new ResizeObserver(()=>{this.view.docView?.lastUpdate<Date.now()-75&&this.onResize()}),this.resizeScroll.observe(e.scrollDOM)),this.addWindowListeners(this.win=e.win),this.start(),typeof IntersectionObserver==`function`&&(this.intersection=new IntersectionObserver(e=>{this.parentCheck<0&&(this.parentCheck=setTimeout(this.listenForScroll.bind(this),1e3)),e.length>0&&e[e.length-1].intersectionRatio>0!=this.intersecting&&(this.intersecting=!this.intersecting,this.intersecting!=this.view.inView&&this.onScrollChanged(document.createEvent(`Event`)))},{threshold:[0,.001]}),this.intersection.observe(this.dom),this.gapIntersection=new IntersectionObserver(e=>{e.length>0&&e[e.length-1].intersectionRatio>0&&this.onScrollChanged(document.createEvent(`Event`))},{})),this.listenForScroll(),this.readSelectionRange()}onScrollChanged(e){this.view.inputState.runHandlers(`scroll`,e),this.intersecting&&this.view.measure()}onScroll(e){this.intersecting&&this.flush(this.pendingRecords().length>0),this.editContext&&this.view.requestMeasure(this.editContext.measureReq),this.onScrollChanged(e)}onResize(){this.resizeTimeout<0&&(this.resizeTimeout=setTimeout(()=>{this.resizeTimeout=-1,this.view.requestMeasure()},50))}onPrint(e){(e.type!=`change`&&e.type||e.matches)&&(this.view.viewState.printing=!0,this.view.measure(),setTimeout(()=>{this.view.viewState.printing=!1,this.view.requestMeasure()},500))}updateGaps(e){if(this.gapIntersection&&(e.length!=this.gaps.length||this.gaps.some((t,n)=>t!=e[n]))){this.gapIntersection.disconnect();for(let t of e)this.gapIntersection.observe(t);this.gaps=e}}onSelectionChange(e){let t=this.selectionChanged;if(this.view.inputState.selectionchange(),!this.readSelectionRange()||this.delayedAndroidKey)return;let{view:n}=this,r=this.selectionRange;if(n.state.facet(Jr)?n.root.activeElement!=this.dom:!Rn(this.dom,r))return;let i=r.anchorNode&&n.docView.tile.nearest(r.anchorNode);i&&i.isWidget()&&i.widget.ignoreEvent(e)?t||(this.selectionChanged=!1):(V.ie&&V.ie_version<=11||V.android&&V.chrome)&&!n.state.selection.main.empty&&r.focusNode&&Bn(r.focusNode,r.focusOffset,r.anchorNode,r.anchorOffset)?this.flushSoon():this.flush(!1)}readSelectionRange(){let{view:e}=this,t=e.dom.isConnected?In(e.root):null;if(!t)return!1;let n=V.safari&&e.root.nodeType==11&&e.root.activeElement==this.dom&&os(this.view,t)||t;if(!n||this.selectionRange.eq(n))return!1;let r=Rn(this.dom,n);return r&&!this.selectionChanged&&e.inputState.lastFocusTime>Date.now()-200&&e.inputState.lastTouchTime<Date.now()-300&&or(this.dom,n)&&this.view.updateState==0?(this.view.inputState.lastFocusTime=0,e.docView.updateSelection(),!1):(this.selectionRange.setRange(n),r&&(this.selectionChanged=!0),!0)}setSelectionRange(e,t){this.selectionRange.set(e.node,e.offset,t.node,t.offset),this.selectionChanged=!1}clearSelectionRange(){this.selectionRange.set(null,0,null,0)}listenForScroll(){this.parentCheck=-1;let e=0,t=null;for(let n=this.dom;n;)if(Pn(n))!t&&e<this.scrollTargets.length&&this.scrollTargets[e]==n?e++:t||=this.scrollTargets.slice(0,e),t&&t.push(n),n=n.assignedSlot||n.parentNode;else if(n.nodeType==11)n=n.host;else break;if(e<this.scrollTargets.length&&!t&&(t=this.scrollTargets.slice(0,e)),t){for(let e of this.scrollTargets)e.removeEventListener(`scroll`,this.onScroll);for(let e of this.scrollTargets=t)e.addEventListener(`scroll`,this.onScroll)}}ignore(e){if(!this.active)return e();try{return this.stop(),e()}finally{this.start(),this.clear()}}start(){this.active||=(this.observer.observe(this.dom,ts),ns&&this.dom.addEventListener(`DOMCharacterDataModified`,this.onCharData),!0)}stop(){this.active&&(this.active=!1,this.observer.disconnect(),ns&&this.dom.removeEventListener(`DOMCharacterDataModified`,this.onCharData))}clear(){this.processRecords(),this.queue.length=0,this.selectionChanged=!1}delayAndroidKey(e,t){if(!this.delayedAndroidKey){let e=()=>{let e=this.delayedAndroidKey;e&&(this.clearDelayedAndroidKey(),this.view.inputState.lastKeyCode=e.keyCode,this.view.inputState.lastKeyTime=Date.now(),!this.flush()&&e.force&&ir(this.dom,e.key,e.keyCode))};this.flushingAndroidKey=this.view.win.requestAnimationFrame(e)}this.delayedAndroidKey&&e!=`Enter`||(this.delayedAndroidKey={key:e,keyCode:t,force:this.lastChange<Date.now()-50||!!this.delayedAndroidKey?.force})}clearDelayedAndroidKey(){this.win.cancelAnimationFrame(this.flushingAndroidKey),this.delayedAndroidKey=null,this.flushingAndroidKey=-1}flushSoon(){this.delayedFlush<0&&(this.delayedFlush=this.view.win.requestAnimationFrame(()=>{this.delayedFlush=-1,this.flush()}))}clearDelayedFlush(){this.delayedFlush>=0&&(this.view.win.cancelAnimationFrame(this.delayedFlush),this.delayedFlush=-1)}forceFlush(){this.clearDelayedFlush(),this.flush()}pendingRecords(){for(let e of this.observer.takeRecords())this.queue.push(e);return this.queue}processRecords(){let e=this.pendingRecords();e.length&&(this.queue=[],this.view.viewState.setMustMeasure());let t=-1,n=-1,r=!1;for(let i of e){let e=this.readMutation(i);e&&(e.typeOver&&(r=!0),t==-1?{from:t,to:n}=e:(t=Math.min(e.from,t),n=Math.max(e.to,n)))}return{from:t,to:n,typeOver:r}}readChange(){let{from:e,to:t,typeOver:n}=this.processRecords(),r=this.selectionChanged&&Rn(this.dom,this.selectionRange);if(e<0&&!r)return null;e>-1&&(this.lastChange=Date.now()),this.view.inputState.lastFocusTime=0,this.selectionChanged=!1;let i=new va(this.view,e,t,n);return this.view.docView.domChanged={newSel:i.newSel?i.newSel.main:null},i}flush(e=!0){if(this.delayedFlush>=0||this.delayedAndroidKey)return!1;e&&this.readSelectionRange();let t=this.selectionChanged,n=this.readChange();if(!n)return this.view.requestMeasure(),!1;let r=this.view.state,i=ba(this.view,n);return this.view.state==r&&(n.domChanged||t)&&this.view.update([]),i}readMutation(e){let t=this.view.docView.tile.nearest(e.target);if(!t||t.isWidget())return null;if(t.markDirty(e.type==`attributes`),e.type==`childList`){let n=is(t,e.previousSibling||e.target.previousSibling,-1),r=is(t,e.nextSibling||e.target.nextSibling,1);return{from:n?t.posAfter(n):t.posAtStart,to:r?t.posBefore(r):t.posAtEnd,typeOver:!1}}return e.type==`characterData`?{from:t.posAtStart,to:t.posAtEnd,typeOver:e.target.nodeValue==e.oldValue}:null}setWindow(e){e!=this.win&&(this.removeWindowListeners(this.win),this.win=e,this.addWindowListeners(this.win))}addWindowListeners(e){e.addEventListener(`resize`,this.onResize),this.printQuery?this.printQuery.addEventListener?this.printQuery.addEventListener(`change`,this.onPrint):this.printQuery.addListener(this.onPrint):e.addEventListener(`beforeprint`,this.onPrint),e.addEventListener(`scroll`,this.onScroll),e.document.addEventListener(`selectionchange`,this.onSelectionChange)}removeWindowListeners(e){e.removeEventListener(`scroll`,this.onScroll),e.removeEventListener(`resize`,this.onResize),this.printQuery?this.printQuery.removeEventListener?this.printQuery.removeEventListener(`change`,this.onPrint):this.printQuery.removeListener(this.onPrint):e.removeEventListener(`beforeprint`,this.onPrint),e.document.removeEventListener(`selectionchange`,this.onSelectionChange)}update(e){this.editContext&&(this.editContext.update(e),e.startState.facet(Jr)!=e.state.facet(Jr)&&(e.view.contentDOM.editContext=e.state.facet(Jr)?this.editContext.editContext:null))}destroy(){var e,t,n;this.stop(),(e=this.intersection)==null||e.disconnect(),(t=this.gapIntersection)==null||t.disconnect(),(n=this.resizeScroll)==null||n.disconnect();for(let e of this.scrollTargets)e.removeEventListener(`scroll`,this.onScroll);this.removeWindowListeners(this.win),clearTimeout(this.parentCheck),clearTimeout(this.resizeTimeout),this.win.cancelAnimationFrame(this.delayedFlush),this.win.cancelAnimationFrame(this.flushingAndroidKey),this.editContext&&(this.view.contentDOM.editContext=null,this.editContext.destroy())}};function is(e,t,n){for(;t;){let r=G.get(t);if(r&&r.parent==e)return r;let i=t.parentNode;t=i==e.dom?n>0?t.nextSibling:t.previousSibling:i}return null}function as(e,t){let n=t.startContainer,r=t.startOffset,i=t.endContainer,a=t.endOffset,o=e.docView.domAtPos(e.state.selection.main.anchor,1);return Bn(o.node,o.offset,i,a)&&([n,r,i,a]=[i,a,n,r]),{anchorNode:n,anchorOffset:r,focusNode:i,focusOffset:a}}function os(e,t){if(t.getComposedRanges){let n=t.getComposedRanges(e.root)[0];if(n)return as(e,n)}let n=null;function r(e){e.preventDefault(),e.stopImmediatePropagation(),n=e.getTargetRanges()[0]}return e.contentDOM.addEventListener(`beforeinput`,r,!0),e.dom.ownerDocument.execCommand(`indent`),e.contentDOM.removeEventListener(`beforeinput`,r,!0),n?as(e,n):null}var ss=class{constructor(e){this.from=0,this.to=0,this.pendingContextChange=null,this.handlers=Object.create(null),this.composing=null,this.resetRange(e.state);let t=this.editContext=new window.EditContext({text:e.state.doc.sliceString(this.from,this.to),selectionStart:this.toContextPos(Math.max(this.from,Math.min(this.to,e.state.selection.main.anchor))),selectionEnd:this.toContextPos(e.state.selection.main.head)});this.handlers.textupdate=n=>{let r=e.state.selection.main,{anchor:i,head:a}=r,o=this.toEditorPos(n.updateRangeStart),s=this.toEditorPos(n.updateRangeEnd);e.inputState.composing>=0&&!this.composing&&(this.composing={contextBase:n.updateRangeStart,editorBase:o,drifted:!1});let c=s-o>n.text.length;o==this.from&&i<this.from?o=i:s==this.to&&i>this.to&&(s=i);let l=Ca(e.state.sliceDoc(o,s),n.text,(c?r.from:r.to)-o,c?`end`:null);if(!l){let t=P.single(this.toEditorPos(n.selectionStart),this.toEditorPos(n.selectionEnd));Ea(t,r)||e.dispatch({selection:t,userEvent:`select`});return}let u={from:l.from+o,to:l.toA+o,insert:k.of(n.text.slice(l.from,l.toB).split(`
`))};if((V.mac||V.android)&&u.from==a-1&&/^\. ?$/.test(n.text)&&e.contentDOM.getAttribute(`autocorrect`)==`off`&&(u={from:o,to:s,insert:k.of([n.text.replace(`.`,` `)])}),this.pendingContextChange=u,!e.state.readOnly){let t=this.to-this.from+(u.to-u.from+u.insert.length);xa(e,u,P.single(this.toEditorPos(n.selectionStart,t),this.toEditorPos(n.selectionEnd,t)))}this.pendingContextChange&&(this.revertPending(e.state),this.setSelection(e.state)),u.from<u.to&&!u.insert.length&&e.inputState.composing>=0&&!/[\\p{Alphabetic}\\p{Number}_]/.test(t.text.slice(Math.max(0,n.updateRangeStart-1),Math.min(t.text.length,n.updateRangeStart+1)))&&this.handlers.compositionend(n)},this.handlers.characterboundsupdate=n=>{let r=[],i=null;for(let t=this.toEditorPos(n.rangeStart),a=this.toEditorPos(n.rangeEnd);t<a;t++){let n=e.coordsForChar(t);i=n&&new DOMRect(n.left,n.top,n.right-n.left,n.bottom-n.top)||i||new DOMRect,r.push(i)}t.updateCharacterBounds(n.rangeStart,r)},this.handlers.textformatupdate=t=>{let n=[];for(let e of t.getTextFormats()){let t=e.underlineStyle,r=e.underlineThickness;if(!/none/i.test(t)&&!/none/i.test(r)){let i=this.toEditorPos(e.rangeStart),a=this.toEditorPos(e.rangeEnd);if(i<a){let e=`text-decoration: underline ${/^[a-z]/.test(t)?t+` `:t==`Dashed`?`dashed `:t==`Squiggle`?`wavy `:``}${/thin/i.test(r)?1:2}px`;n.push(H.mark({attributes:{style:e}}).range(i,a))}}}e.dispatch({effects:Kr.of(H.set(n))})},this.handlers.compositionstart=()=>{e.inputState.composing<0&&(e.inputState.composing=0,e.inputState.compositionFirstChange=!0)},this.handlers.compositionend=()=>{if(e.inputState.composing=-1,e.inputState.compositionFirstChange=null,this.composing){let{drifted:t}=this.composing;this.composing=null,t&&this.reset(e.state)}};for(let e in this.handlers)t.addEventListener(e,this.handlers[e]);this.measureReq={read:e=>{let t=In(e.root);t&&t.rangeCount&&this.editContext.updateSelectionBounds(t.getRangeAt(0).getBoundingClientRect())}}}applyEdits(e){let t=0,n=!1,r=this.pendingContextChange;return e.changes.iterChanges((i,a,o,s,c)=>{if(n)return;let l=c.length-(a-i);if(r&&a>=r.to){if(r.from==i&&r.to==a&&r.insert.eq(c)){r=this.pendingContextChange=null,t+=l,this.to+=l;return}r=null,this.revertPending(e.state)}if(i+=t,a+=t,a<=this.from)this.from+=l,this.to+=l;else if(i<this.to){if(i<this.from||a>this.to||this.to-this.from+c.length>3e4){n=!0;return}this.editContext.updateText(this.toContextPos(i),this.toContextPos(a),c.toString()),this.to+=l}t+=l}),r&&!n&&this.revertPending(e.state),!n}update(e){let t=this.pendingContextChange,n=e.startState.selection.main;this.composing&&(this.composing.drifted||!e.changes.touchesRange(n.from,n.to)&&e.transactions.some(e=>!e.isUserEvent(`input.type`)&&e.changes.touchesRange(this.from,this.to)))?(this.composing.drifted=!0,this.composing.editorBase=e.changes.mapPos(this.composing.editorBase)):!this.applyEdits(e)||!this.rangeIsValid(e.state)?(this.pendingContextChange=null,this.reset(e.state)):(e.docChanged||e.selectionSet||t)&&this.setSelection(e.state),(e.geometryChanged||e.docChanged||e.selectionSet)&&e.view.requestMeasure(this.measureReq)}resetRange(e){let{head:t}=e.selection.main;this.from=Math.max(0,t-1e4),this.to=Math.min(e.doc.length,t+1e4)}reset(e){this.resetRange(e),this.editContext.updateText(0,this.editContext.text.length,e.doc.sliceString(this.from,this.to)),this.setSelection(e)}revertPending(e){let t=this.pendingContextChange;this.pendingContextChange=null,this.editContext.updateText(this.toContextPos(t.from),this.toContextPos(t.from+t.insert.length),e.doc.sliceString(t.from,t.to))}setSelection(e){let{main:t}=e.selection,n=this.toContextPos(Math.max(this.from,Math.min(this.to,t.anchor))),r=this.toContextPos(t.head);(this.editContext.selectionStart!=n||this.editContext.selectionEnd!=r)&&this.editContext.updateSelection(n,r)}rangeIsValid(e){let{head:t}=e.selection.main;return!(this.from>0&&t-this.from<500||this.to<e.doc.length&&this.to-t<500||this.to-this.from>3e4)}toEditorPos(e,t=this.to-this.from){e=Math.min(e,t);let n=this.composing;return n&&n.drifted?n.editorBase+(e-n.contextBase):e+this.from}toContextPos(e){let t=this.composing;return t&&t.drifted?t.contextBase+(e-t.editorBase):e-this.from}destroy(){for(let e in this.handlers)this.editContext.removeEventListener(e,this.handlers[e])}},q=class e{get state(){return this.viewState.state}get viewport(){return this.viewState.viewport}get visibleRanges(){return this.viewState.visibleRanges}get inView(){return this.viewState.inView}get composing(){return!!this.inputState&&this.inputState.composing>0}get compositionStarted(){return!!this.inputState&&this.inputState.composing>=0}get root(){return this._root}get win(){return this.dom.ownerDocument.defaultView||window}constructor(e={}){this.plugins=[],this.pluginMap=new Map,this.editorAttrs={},this.contentAttrs={},this.bidiCache=[],this.destroyed=!1,this.updateState=2,this.measureScheduled=-1,this.measureRequests=[],this.clearAnnouncement=-1,this.contentDOM=document.createElement(`div`),this.scrollDOM=document.createElement(`div`),this.scrollDOM.tabIndex=-1,this.scrollDOM.className=`cm-scroller`,this.scrollDOM.appendChild(this.contentDOM),this.announceDOM=document.createElement(`div`),this.announceDOM.className=`cm-announced`,this.announceDOM.setAttribute(`aria-live`,`polite`),this.dom=document.createElement(`div`),this.dom.appendChild(this.announceDOM),this.dom.appendChild(this.scrollDOM),e.parent&&e.parent.appendChild(this.dom);let{dispatch:t}=e;this.dispatchTransactions=e.dispatchTransactions||t&&(e=>e.forEach(e=>t(e,this)))||(e=>this.update(e)),this.dispatch=this.dispatch.bind(this),this._root=e.root||ar(e.parent)||document,this.viewState=new Lo(this,e.state||R.create(e)),e.scrollTo&&e.scrollTo.is(Gr)&&(this.viewState.scrollTarget=e.scrollTo.value.clip(this.viewState.state)),this.plugins=this.state.facet(Xr).map(e=>new Qr(e));for(let e of this.plugins)e.update(this);this.observer=new rs(this),this.inputState=new Da(this),this.inputState.ensureHandlers(this.plugins),this.docView=new Vi(this),this.mountStyles(),this.updateAttrs(),this.updateState=0,this.requestMeasure(),document.fonts?.ready&&document.fonts.ready.then(()=>{this.viewState.mustMeasureContent=`refresh`,this.requestMeasure()})}dispatch(...e){let t=e.length==1&&e[0]instanceof ft?e:e.length==1&&Array.isArray(e[0])?e[0]:[this.state.update(...e)];this.dispatchTransactions(t,this)}update(t){if(this.updateState!=0)throw Error(`Calls to EditorView.update are not allowed while an update is in progress`);let n=!1,r=!1,i,a=this.state;for(let e of t){if(e.startState!=a)throw RangeError(`Trying to update state with a transaction that doesn't start from the previous state.`);a=e.state}if(this.destroyed){this.viewState.state=a;return}let o=this.hasFocus,s=0,c=null;t.some(e=>e.annotation(oo))?(this.inputState.notifiedFocused=o,s=1):o!=this.inputState.notifiedFocused&&(this.inputState.notifiedFocused=o,c=so(a,o),c||(s=1));let l=this.observer.delayedAndroidKey,u=null;if(l?(this.observer.clearDelayedAndroidKey(),u=this.observer.readChange()):this.observer.delayedFlush>-1?(this.observer.clearDelayedFlush(),u=this.observer.readChange()):this.observer.clear(),(u&&!this.state.doc.eq(a.doc)||!this.state.selection.eq(a.selection))&&(u=null),a.facet(R.phrases)!=this.state.facet(R.phrases))return this.setState(a);i=pi.create(this,a,t),i.flags|=s;let d=this.viewState.scrollTarget;try{this.updateState=2;for(let n of t){if(d&&=d.map(n.changes),n.scrollIntoView){let{main:t}=n.state.selection,{x:r,y:i}=this.state.facet(e.cursorScrollMargin);d=new Wr(t.empty?t:P.cursor(t.head,t.head>t.anchor?-1:1),`nearest`,`nearest`,i,r)}for(let e of n.effects)e.is(Gr)&&(d=e.value.clip(this.state))}this.viewState.update(i,d),this.bidiCache=us.update(this.bidiCache,i.changes),i.empty||(this.updatePlugins(i),this.inputState.update(i)),n=this.docView.update(i),this.state.facet(di)!=this.styleModules&&this.mountStyles(),r=this.updateAttrs(),this.showAnnouncements(t),this.docView.updateSelection(n,t.some(e=>e.isUserEvent(`select.pointer`)))}finally{this.updateState=0}if(i.startState.facet(qo)!=i.state.facet(qo)&&this.viewState.setMustMeasure(),(n||r||d||this.viewState.mustEnforceCursorAssoc||this.viewState.mustMeasureContent)&&this.requestMeasure(),n&&this.docViewUpdate(),!i.empty)for(let e of this.state.facet(Ir))try{e(i)}catch(e){qr(this.state,e,`update listener`)}(c||u)&&Promise.resolve().then(()=>{c&&this.state==c.startState&&this.dispatch(c),u&&!ba(this,u)&&l.force&&ir(this.contentDOM,l.key,l.keyCode)})}setState(e){if(this.updateState!=0)throw Error(`Calls to EditorView.setState are not allowed while an update is in progress`);if(this.destroyed){this.viewState.state=e;return}this.updateState=2;let t=this.hasFocus;try{for(let e of this.plugins)e.destroy(this);this.viewState=new Lo(this,e),this.plugins=e.facet(Xr).map(e=>new Qr(e)),this.pluginMap.clear();for(let e of this.plugins)e.update(this);this.docView.destroy(),this.docView=new Vi(this),this.inputState.ensureHandlers(this.plugins),this.mountStyles(),this.updateAttrs(),this.bidiCache=[]}finally{this.updateState=0}t&&this.focus(),this.requestMeasure()}updatePlugins(e){let t=e.startState.facet(Xr),n=e.state.facet(Xr);if(t!=n){let r=[];for(let i of n){let n=t.indexOf(i);if(n<0)r.push(new Qr(i));else{let t=this.plugins[n];t.mustUpdate=e,r.push(t)}}for(let t of this.plugins)t.mustUpdate!=e&&t.destroy(this);this.plugins=r,this.pluginMap.clear()}else for(let t of this.plugins)t.mustUpdate=e;for(let e=0;e<this.plugins.length;e++)this.plugins[e].update(this);t!=n&&this.inputState.ensureHandlers(this.plugins)}docViewUpdate(){for(let e of this.plugins){let t=e.value;if(t&&t.docViewUpdate)try{t.docViewUpdate(this)}catch(e){qr(this.state,e,`doc view update listener`)}}}measure(e=!0){if(this.destroyed)return;if(this.measureScheduled>-1&&this.win.cancelAnimationFrame(this.measureScheduled),this.observer.delayedAndroidKey){this.measureScheduled=-1,this.requestMeasure();return}this.measureScheduled=0,e&&this.observer.forceFlush();let t=null,n=this.viewState.scrollParent,r=this.viewState.getScrollOffset(),{scrollAnchorPos:i,scrollAnchorHeight:a,scaleY:o}=this.viewState;Math.abs(r-this.viewState.scrollOffset)>1&&(a=-1),this.viewState.scrollAnchorHeight=-1;try{for(let e=0;;e++){if(a<0){if(sr(n||this.win))i=-1,a=this.viewState.heightMap.height/this.viewState.scaleY;else{let e=this.viewState.scrollAnchorAt(r);i=e.from,a=e.top}o=this.viewState.scaleY}this.updateState=1;let s=this.viewState.measure();if(!s&&!this.measureRequests.length&&this.viewState.scrollTarget==null)break;if(e>5){console.warn(this.measureRequests.length?`Measure loop restarted more than 5 times`:`Viewport failed to stabilize`);break}let c=[];s&4||([this.measureRequests,c]=[c,this.measureRequests]);let l=c.map(e=>{try{return e.read(this)}catch(e){return qr(this.state,e),ls}}),u=pi.create(this,this.state,[]),d=!1;u.flags|=s,t?t.flags|=s:t=u,this.updateState=2,u.empty||(this.updatePlugins(u),this.inputState.update(u),this.updateAttrs(),d=this.docView.update(u),d&&this.docViewUpdate());for(let e=0;e<c.length;e++)if(l[e]!=ls)try{let t=c[e];t.write&&t.write(l[e],this)}catch(e){qr(this.state,e)}if(d&&this.docView.updateSelection(!0),!u.viewportChanged&&this.measureRequests.length==0){if(this.viewState.editorHeight){if(this.viewState.scrollTarget){this.docView.scrollIntoView(this.viewState.scrollTarget),this.viewState.scrollTarget=null,a=-1;continue}{let e=(i<0?this.viewState.heightMap.height:this.viewState.lineBlockAt(i).top)/this.viewState.scaleY-a/o;if((e>1||e<-1)&&!(V.ios&&this.inputState.lastIOSMomentumScroll>Date.now()-100)&&(n==this.scrollDOM||this.hasFocus||Math.max(this.inputState.lastWheelEvent,this.inputState.lastTouchTime)>Date.now()-100)){r+=e,n?i<0?n.scrollTop=n.scrollHeight:n.scrollTop+=e:this.win.scrollBy(0,e),a=-1;continue}}}break}}}finally{this.updateState=0,this.measureScheduled=-1}if(t&&!t.empty)for(let e of this.state.facet(Ir))e(t)}get themeClasses(){return Yo+` `+(this.state.facet(Jo)?Zo:Xo)+` `+this.state.facet(qo)}updateAttrs(){let e=ds(this,$r,{class:`cm-editor`+(this.hasFocus?` cm-focused `:` `)+this.themeClasses}),t={spellcheck:`false`,autocorrect:`off`,autocapitalize:`off`,writingsuggestions:`false`,translate:`no`,contenteditable:this.state.facet(Jr)?`true`:`false`,class:`cm-content`,style:`${V.tabSize}: ${this.state.tabSize}`,role:`textbox`,"aria-multiline":`true`};this.state.readOnly&&(t[`aria-readonly`]=`true`),ds(this,ei,t);let n=this.observer.ignore(()=>{let n=Cn(this.contentDOM,this.contentAttrs,t),r=Cn(this.dom,this.editorAttrs,e);return n||r});return this.editorAttrs=e,this.contentAttrs=t,n}showAnnouncements(t){let n=!0;for(let r of t)for(let t of r.effects)if(t.is(e.announce)){n&&=(this.announceDOM.textContent=``,this.win.clearTimeout(this.clearAnnouncement),this.clearAnnouncement=this.win.setTimeout(()=>{this.announceDOM.textContent=`\xA0`},200),!1);let e=this.announceDOM.appendChild(document.createElement(`div`));e.textContent=t.value}}mountStyles(){this.styleModules=this.state.facet(di);let t=this.state.facet(e.cspNonce);Xt.mount(this.root,this.styleModules.concat(es).reverse(),t?{nonce:t}:void 0)}readMeasured(){if(this.updateState==2)throw Error(`Reading the editor layout isn't allowed during an update`);this.updateState==0&&this.measureScheduled>-1&&this.measure(!1)}requestMeasure(e){if(this.measureScheduled<0&&(this.measureScheduled=this.win.requestAnimationFrame(()=>this.measure())),e){if(this.measureRequests.indexOf(e)>-1)return;if(e.key!=null){for(let t=0;t<this.measureRequests.length;t++)if(this.measureRequests[t].key===e.key){this.measureRequests[t]=e;return}}this.measureRequests.push(e)}}plugin(e){let t=this.pluginMap.get(e);return(t===void 0||t&&t.plugin!=e)&&this.pluginMap.set(e,t=this.plugins.find(t=>t.plugin==e)||null),t&&t.update(this).value}get documentTop(){return this.contentDOM.getBoundingClientRect().top+this.viewState.paddingTop}get documentPadding(){return{top:this.viewState.paddingTop,bottom:this.viewState.paddingBottom}}get scaleX(){return this.viewState.scaleX}get scaleY(){return this.viewState.scaleY}elementAtHeight(e){return this.readMeasured(),this.viewState.elementAtHeight(e)}lineBlockAtHeight(e){return this.readMeasured(),this.viewState.lineBlockAtHeight(e)}get viewportLineBlocks(){return this.viewState.viewportLines}lineBlockAt(e){return this.viewState.lineBlockAt(e)}get contentHeight(){return this.viewState.contentHeight}moveByChar(e,t,n){return la(this,e,ia(this,e,t,n))}moveByGroup(e,t){return la(this,e,ia(this,e,t,t=>aa(this,e.head,t)))}visualLineSide(e,t){return t?P.cursor(e.to,1):P.cursor(e.from,-1)}moveToLineBoundary(e,t,n=!0){return ra(this,e,t,n)}moveVertically(e,t,n){return la(this,e,oa(this,e,t,n))}domAtPos(e,t=1){return this.docView.domAtPos(e,t)}posAtDOM(e,t=0){return this.docView.posFromDOM(e,t)}posAtCoords(e,t=!0){this.readMeasured();let n=da(this,e,t);return n&&n.pos}posAndSideAtCoords(e,t=!0){return this.readMeasured(),da(this,e,t)}coordsAtPos(e,t=1){this.readMeasured();let n=this.state.doc.lineAt(e),r=this.bidiSpans(n),i=r[br.find(r,e-n.from,-1,t)];return n.length&&(e==n.from&&t<0||e==n.to&&t>0)&&i.dir!=this.textDirectionAt(n.from)&&(e==n.to?(e=n.from+i.from,t=1):(e=n.from+i.to,t=-1)),this.docView.coordsAt(e,t,i.dir==U.RTL)}coordsForChar(e){return this.readMeasured(),this.docView.coordsForChar(e)}get defaultCharacterWidth(){return this.viewState.heightOracle.charWidth}get defaultLineHeight(){return this.viewState.heightOracle.lineHeight}get textDirection(){return this.viewState.defaultTextDirection}textDirectionAt(e){return!this.state.facet(Vr)||e<this.viewport.from||e>this.viewport.to?this.textDirection:(this.readMeasured(),this.docView.textDirectionAt(e))}get lineWrapping(){return this.viewState.heightOracle.lineWrapping}bidiSpans(e){if(e.length>cs)return Or(e.length);let t=this.textDirectionAt(e.from),n;for(let r of this.bidiCache)if(r.from==e.from&&r.dir==t&&(r.fresh||xr(r.isolates,n=oi(this,e))))return r.order;n||=oi(this,e);let r=Dr(e.text,t,n);return this.bidiCache.push(new us(e.from,e.to,t,n,!0,r)),r}get hasFocus(){return(this.dom.ownerDocument.hasFocus()||V.safari&&this.inputState?.lastContextMenu>Date.now()-3e4)&&this.root.activeElement==this.contentDOM}focus(){this.observer.ignore(()=>{tr(this.contentDOM),this.docView.updateSelection()})}setRoot(e){this._root!=e&&(this._root=e,this.observer.setWindow((e.nodeType==9?e:e.ownerDocument).defaultView||window),this.mountStyles())}destroy(){this.root.activeElement==this.contentDOM&&this.contentDOM.blur();for(let e of this.plugins)e.destroy(this);this.plugins=[],this.inputState.destroy(),this.docView.destroy(),this.dom.remove(),this.observer.destroy(),this.win.clearTimeout(this.clearAnnouncement),this.measureScheduled>-1&&this.win.cancelAnimationFrame(this.measureScheduled),this.destroyed=!0}static scrollIntoView(e,t={}){return Gr.of(new Wr(typeof e==`number`?P.cursor(e):e,t.y??`nearest`,t.x??`nearest`,t.yMargin??5,t.xMargin??5))}scrollSnapshot(){let{scrollTop:e,scrollLeft:t}=this.scrollDOM,n=this.viewState.scrollAnchorAt(e);return Gr.of(new Wr(P.cursor(n.from),`start`,`start`,n.top-e,t,!0))}setTabFocusMode(e){e==null?this.inputState.tabFocusMode=this.inputState.tabFocusMode<0?0:-1:typeof e==`boolean`?this.inputState.tabFocusMode=e?0:-1:this.inputState.tabFocusMode!=0&&(this.inputState.tabFocusMode=Date.now()+e)}static domEventHandlers(e){return Zr.define(()=>({}),{eventHandlers:e})}static domEventObservers(e){return Zr.define(()=>({}),{eventObservers:e})}static theme(e,t){let n=Xt.newName(),r=[qo.of(n),di.of($o(`.${n}`,e))];return t&&t.dark&&r.push(Jo.of(!0)),r}static baseTheme(e){return Je.lowest(di.of($o(`.`+Yo,e,Qo)))}static findFromDOM(e){let t=e.querySelector(`.cm-content`);return(t&&G.get(t)||G.get(e))?.root?.view||null}};q.styleModule=di,q.inputHandler=Lr,q.clipboardInputFilter=zr,q.clipboardOutputFilter=Br,q.scrollHandler=Ur,q.focusChangeEffect=Rr,q.perLineTextDirection=Vr,q.exceptionSink=Fr,q.updateListener=Ir,q.editable=Jr,q.mouseSelectionStyle=Pr,q.dragMovesSelection=Nr,q.clickAddsSelectionRange=Mr,q.decorations=ti,q.blockWrappers=ni,q.outerDecorations=ri,q.atomicRanges=ii,q.bidiIsolatedRanges=ai,q.cursorScrollMargin=F.define({combine:e=>{let t=5,n=5;for(let r of e)typeof r==`number`?t=n=r:{x:t,y:n}=r;return{x:t,y:n}}}),q.coveredMargins=li,q.scrollMargins=ci,q.darkTheme=Jo,q.cspNonce=F.define({combine:e=>e.length?e[0]:``}),q.contentAttributes=ei,q.editorAttributes=$r,q.lineWrapping=q.contentAttributes.of({class:`cm-lineWrapping`}),q.announce=I.define();var cs=4096,ls={},us=class e{constructor(e,t,n,r,i,a){this.from=e,this.to=t,this.dir=n,this.isolates=r,this.fresh=i,this.order=a}static update(t,n){if(n.empty&&!t.some(e=>e.fresh))return t;let r=[],i=t.length?t[t.length-1].dir:U.LTR;for(let a=Math.max(0,t.length-10);a<t.length;a++){let o=t[a];o.dir==i&&!n.touchesRange(o.from,o.to)&&r.push(new e(n.mapPos(o.from,1),n.mapPos(o.to,-1),o.dir,o.isolates,!1,o.order))}return r}};function ds(e,t,n){for(let r=e.state.facet(t),i=r.length-1;i>=0;i--){let t=r[i],a=typeof t==`function`?t(e):t;a&&yn(a,n)}return n}var fs=V.mac?`mac`:V.windows?`win`:V.linux?`linux`:`key`;function ps(e,t){let n=e.split(/-(?!$)/),r=n[n.length-1];r==`Space`&&(r=` `);let i,a,o,s;for(let e=0;e<n.length-1;++e){let r=n[e];if(/^(cmd|meta|m)$/i.test(r))s=!0;else if(/^a(lt)?$/i.test(r))i=!0;else if(/^(c|ctrl|control)$/i.test(r))a=!0;else if(/^s(hift)?$/i.test(r))o=!0;else if(/^mod$/i.test(r))t==`mac`?s=!0:a=!0;else throw Error(`Unrecognized modifier name: `+r)}return i&&(r=`Alt-`+r),a&&(r=`Ctrl-`+r),s&&(r=`Meta-`+r),o&&(r=`Shift-`+r),r}function ms(e,t,n){return t.altKey&&(e=`Alt-`+e),t.ctrlKey&&(e=`Ctrl-`+e),t.metaKey&&(e=`Meta-`+e),n!==!1&&t.shiftKey&&(e=`Shift-`+e),e}var hs=Je.default(q.domEventHandlers({keydown(e,t){return ws(vs(t.state),e,t,`editor`)}})),gs=F.define({enables:hs}),_s=new WeakMap;function vs(e){let t=e.facet(gs),n=_s.get(t);return n||_s.set(t,n=Ss(t.reduce((e,t)=>e.concat(t),[]))),n}function ys(e,t,n){return ws(vs(e.state),t,e,n)}var bs=null,xs=4e3;function Ss(e,t=fs){let n=Object.create(null),r=Object.create(null),i=(e,t)=>{let n=r[e];if(n==null)r[e]=t;else if(n!=t)throw Error(`Key binding `+e+` is used both as a regular binding and as a multi-stroke prefix`)},a=(e,r,a,o,s)=>{let c=n[e]||(n[e]=Object.create(null)),l=r.split(/ (?!$)/).map(e=>ps(e,t));for(let t=1;t<l.length;t++){let n=l.slice(0,t).join(` `);i(n,!0),c[n]||(c[n]={preventDefault:!0,stopPropagation:!1,run:[t=>{let r=bs={view:t,prefix:n,scope:e};return setTimeout(()=>{bs==r&&(bs=null)},xs),!0}]})}let u=l.join(` `);i(u,!1);let d=c[u]||(c[u]={preventDefault:!1,stopPropagation:!1,run:(c._any?.run)?.slice()||[]});a&&d.run.push(a),o&&(d.preventDefault=!0),s&&(d.stopPropagation=!0)};for(let r of e){let e=r.scope?r.scope.split(` `):[`editor`];if(r.any)for(let t of e){let e=n[t]||(n[t]=Object.create(null));e._any||={preventDefault:!1,stopPropagation:!1,run:[]};let{any:i}=r;for(let t in e)e[t].run.push(e=>i(e,Cs))}let i=r[t]||r.key;if(i)for(let t of e)a(t,i,r.run,r.preventDefault,r.stopPropagation),r.shift&&a(t,`Shift-`+i,r.shift,r.preventDefault,r.stopPropagation)}return n}var Cs=null;function ws(e,t,n,r){Cs=t;let i=on(t),a=Ee(M(i,0))==i.length&&i!=` `,o=``,s=!1,c=!1,l=!1;bs&&bs.view==n&&bs.scope==r&&(o=bs.prefix+` `,Na.indexOf(t.keyCode)<0&&(c=!0,bs=null));let u=new Set,d=e=>{if(e){for(let t of e.run)if(!u.has(t)&&(u.add(t),t(n)))return e.stopPropagation&&(l=!0),!0;e.preventDefault&&(e.stopPropagation&&(l=!0),c=!0)}return!1},f=e[r],p,m;return f&&(d(f[o+ms(i,t,!a)])?s=!0:a&&(t.altKey||t.metaKey||t.ctrlKey)&&!(V.windows&&t.ctrlKey&&t.altKey)&&!(V.mac&&t.altKey&&!(t.ctrlKey||t.metaKey))&&(p=$t[t.keyCode])&&p!=i?(d(f[o+ms(p,t,!0)])||t.shiftKey&&(m=en[t.keyCode])!=i&&m!=p&&d(f[o+ms(m,t,!1)]))&&(s=!0):a&&t.shiftKey&&d(f[o+ms(i,t,!0)])&&(s=!0),!s&&d(f._any)&&(s=!0)),c&&(s=!0),s&&l&&t.stopPropagation(),Cs=null,s}var Ts=class e{constructor(e,t,n,r,i){this.className=e,this.left=t,this.top=n,this.width=r,this.height=i}draw(){let e=document.createElement(`div`);return e.className=this.className,this.adjust(e),e}update(e,t){return t.className==this.className&&(this.adjust(e),!0)}adjust(e){e.style.left=this.left+`px`,e.style.top=this.top+`px`,this.width!=null&&(e.style.width=this.width+`px`),e.style.height=this.height+`px`}eq(e){return this.left==e.left&&this.top==e.top&&this.width==e.width&&this.height==e.height&&this.className==e.className}static forRange(t,n,r){if(r.empty){let i=t.coordsAtPos(r.head,r.assoc||1);if(!i)return[];let a=Es(t);return[new e(n,i.left-a.left,i.top-a.top,null,i.bottom-i.top)]}return Os(t,n,r)}};function Es(e){let t=e.scrollDOM.getBoundingClientRect();return{left:(e.textDirection==U.LTR?t.left:t.right-e.scrollDOM.clientWidth*e.scaleX)-e.scrollDOM.scrollLeft*e.scaleX,top:t.top-e.scrollDOM.scrollTop*e.scaleY}}function Ds(e,t,n,r){let i=e.coordsAtPos(t,n*2);if(!i)return r;let a=e.dom.getBoundingClientRect(),o=(i.top+i.bottom)/2,s=e.posAtCoords({x:a.left+1,y:o}),c=e.posAtCoords({x:a.right-1,y:o});return s==null||c==null?r:{from:Math.max(r.from,Math.min(s,c)),to:Math.min(r.to,Math.max(s,c))}}function Os(e,t,n){if(n.to<=e.viewport.from||n.from>=e.viewport.to)return[];let r=Math.max(n.from,e.viewport.from),i=Math.min(n.to,e.viewport.to),a=e.textDirection==U.LTR,o=e.contentDOM,s=o.getBoundingClientRect(),c=Es(e),l=o.querySelector(`.cm-line`),u=l&&window.getComputedStyle(l),d=s.left+(u?parseInt(u.paddingLeft)+Math.min(0,parseInt(u.textIndent)):0),f=s.right-(u?parseInt(u.paddingRight):0),p=na(e,r,1),m=na(e,i,-1),h=p.type==En.Text?p:null,g=m.type==En.Text?m:null;if(h&&(e.lineWrapping||p.widgetLineBreaks)&&(h=Ds(e,r,1,h)),g&&(e.lineWrapping||m.widgetLineBreaks)&&(g=Ds(e,i,-1,g)),h&&g&&h.from==g.from&&h.to==g.to)return v(y(n.from,n.to,h));{let t=h?y(n.from,null,h):b(p,!1),r=g?y(null,n.to,g):b(m,!0),i=[];return(h||p).to<(g||m).from-(h&&g?1:0)||p.widgetLineBreaks>1&&t.bottom+e.defaultLineHeight/2<r.top?i.push(_(d,t.bottom,f,r.top)):t.bottom<r.top&&e.elementAtHeight((t.bottom+r.top)/2).type==En.Text&&(t.bottom=r.top=(t.bottom+r.top)/2),v(t).concat(i).concat(v(r))}function _(e,n,r,i){return new Ts(t,e-c.left,n-c.top,Math.max(0,r-e),i-n)}function v({top:e,bottom:t,horizontal:n}){let r=[];for(let i=0;i<n.length;i+=2)r.push(_(n[i],e,n[i+1],t));return r}function y(t,n,r){let i=1e9,o=-1e9,s=[];function c(t,n,c,l,u){let p=e.coordsAtPos(t,t==r.to?-2:2),m=e.coordsAtPos(c,c==r.from?2:-2);p&&m&&(i=Math.min(p.top,m.top,i),o=Math.max(p.bottom,m.bottom,o),u==U.LTR?s.push(a&&n?d:p.left,a&&l?f:m.right):s.push(!a&&l?d:m.left,!a&&n?f:p.right))}let l=t??r.from,u=n??r.to;for(let r of e.visibleRanges)if(r.to>l&&r.from<u)for(let i=Math.max(r.from,l),a=Math.min(r.to,u);;){let r=e.state.doc.lineAt(i);for(let o of e.bidiSpans(r)){let e=o.from+r.from,s=o.to+r.from;if(e>=a)break;s>i&&c(Math.max(e,i),t==null&&e<=l,Math.min(s,a),n==null&&s>=u,o.dir)}if(i=r.to+1,i>=a)break}return s.length==0&&c(l,t==null,u,n==null,e.textDirection),{top:i,bottom:o,horizontal:s}}function b(e,t){let n=s.top+(t?e.top:e.bottom);return{top:n,bottom:n,horizontal:[]}}}function ks(e,t){return e.constructor==t.constructor&&e.eq(t)}var As=class{constructor(e,t){this.view=e,this.layer=t,this.drawn=[],this.scaleX=1,this.scaleY=1,this.measureReq={read:this.measure.bind(this),write:this.draw.bind(this)},this.dom=e.scrollDOM.appendChild(document.createElement(`div`)),this.dom.classList.add(`cm-layer`),t.above&&this.dom.classList.add(`cm-layer-above`),t.class&&this.dom.classList.add(t.class),this.scale(),this.dom.setAttribute(`aria-hidden`,`true`),this.setOrder(e.state),e.requestMeasure(this.measureReq),t.mount&&t.mount(this.dom,e)}update(e){e.startState.facet(js)!=e.state.facet(js)&&this.setOrder(e.state),(this.layer.update(e,this.dom)||e.geometryChanged)&&(this.scale(),e.view.requestMeasure(this.measureReq))}docViewUpdate(e){this.layer.updateOnDocViewUpdate!==!1&&e.requestMeasure(this.measureReq)}setOrder(e){let t=0,n=e.facet(js);for(;t<n.length&&n[t]!=this.layer;)t++;this.dom.style.zIndex=String((this.layer.above?150:-1)-t)}measure(){return this.layer.markers(this.view)}scale(){let{scaleX:e,scaleY:t}=this.view;(e!=this.scaleX||t!=this.scaleY)&&(this.scaleX=e,this.scaleY=t,this.dom.style.transform=`scale(${1/e}, ${1/t})`)}draw(e){if(e.length!=this.drawn.length||e.some((e,t)=>!ks(e,this.drawn[t]))){let t=this.dom.firstChild,n=0;for(let r of e)r.update&&t&&r.constructor&&this.drawn[n].constructor&&r.update(t,this.drawn[n])?(t=t.nextSibling,n++):this.dom.insertBefore(r.draw(),t);for(;t;){let e=t.nextSibling;t.remove(),t=e}this.drawn=e,V.webkit&&(this.dom.style.display=this.dom.firstChild?``:`none`)}}destroy(){this.layer.destroy&&this.layer.destroy(this.dom,this.view),this.dom.remove()}},js=F.define();function Ms(e){return[Zr.define(t=>new As(t,e)),js.of(e)]}var Ns=!V.ios,Ps=F.define({combine(e){return Tt(e,{cursorBlinkRate:1200,drawRangeCursor:!0,iosSelectionHandles:!0},{cursorBlinkRate:(e,t)=>Math.min(e,t),drawRangeCursor:(e,t)=>e||t})}});function Fs(e={}){return[Ps.of(e),Ls,zs,Vs,Hr.of(!0)]}function Is(e){return e.startState.facet(Ps)!=e.state.facet(Ps)}var Ls=Ms({above:!0,markers(e){let{state:t}=e,n=t.facet(Ps),r=[];for(let i of t.selection.ranges){let a=i==t.selection.main;if(i.empty||n.drawRangeCursor&&!(a&&V.ios&&n.iosSelectionHandles)){let t=a?`cm-cursor cm-cursor-primary`:`cm-cursor cm-cursor-secondary`,n=i.empty?i:P.cursor(i.head,i.assoc);for(let i of Ts.forRange(e,t,n))r.push(i)}}return r},update(e,t){e.transactions.some(e=>e.selection)&&(t.style.animationName=t.style.animationName==`cm-blink`?`cm-blink2`:`cm-blink`);let n=Is(e);return n&&Rs(e.state,t),e.docChanged||e.selectionSet||n},mount(e,t){Rs(t.state,e)},class:`cm-cursorLayer`});function Rs(e,t){t.style.animationDuration=e.facet(Ps).cursorBlinkRate+`ms`}var zs=Ms({above:!1,markers(e){let t=[],{main:n,ranges:r}=e.state.selection;for(let i of r)if(!i.empty&&(Ns||i!=n))for(let n of Ts.forRange(e,`cm-selectionBackground`,i))t.push(n);if(V.ios&&!n.empty&&e.state.facet(Ps).iosSelectionHandles){for(let r of Ts.forRange(e,`cm-selectionHandle cm-selectionHandle-start`,P.cursor(n.from,1)))t.push(r);for(let r of Ts.forRange(e,`cm-selectionHandle cm-selectionHandle-end`,P.cursor(n.to,1)))t.push(r)}return t},update(e,t){return e.docChanged||e.selectionSet||e.viewportChanged||Is(e)},class:`cm-selectionLayer`}),Bs=V.gecko&&V.gecko_version==153?`#ffffff01`:`transparent`,Vs=Je.highest(q.theme({".cm-line":{...Ns?{"& ::selection, &::selection":{backgroundColor:`${Bs} !important`}}:{},caretColor:`transparent !important`},".cm-content":{caretColor:`transparent !important`,"& :focus":{caretColor:`initial !important`,...Ns?{"&::selection, & ::selection":{backgroundColor:`Highlight !important`}}:{}}}})),Hs=I.define({map(e,t){return e==null?null:t.mapPos(e)}}),Us=Ge.define({create(){return null},update(e,t){return e!=null&&(e=t.changes.mapPos(e)),t.effects.reduce((e,t)=>t.is(Hs)?t.value:e,e)}}),Ws=Zr.fromClass(class{constructor(e){this.view=e,this.cursor=null,this.measureReq={read:this.readPos.bind(this),write:this.drawCursor.bind(this)}}update(e){var t;let n=e.state.field(Us);n==null?this.cursor!=null&&((t=this.cursor)==null||t.remove(),this.cursor=null):(this.cursor||(this.cursor=this.view.scrollDOM.appendChild(document.createElement(`div`)),this.cursor.className=`cm-dropCursor`),(e.startState.field(Us)!=n||e.docChanged||e.geometryChanged)&&this.view.requestMeasure(this.measureReq))}readPos(){let{view:e}=this,t=e.state.field(Us),n=t!=null&&e.coordsAtPos(t);if(!n)return null;let r=e.scrollDOM.getBoundingClientRect();return{left:n.left-r.left+e.scrollDOM.scrollLeft*e.scaleX,top:n.top-r.top+e.scrollDOM.scrollTop*e.scaleY,height:n.bottom-n.top}}drawCursor(e){if(this.cursor){let{scaleX:t,scaleY:n}=this.view;e?(this.cursor.style.left=e.left/t+`px`,this.cursor.style.top=e.top/n+`px`,this.cursor.style.height=e.height/n+`px`):this.cursor.style.left=`-100000px`}}destroy(){this.cursor&&this.cursor.remove()}setDropPos(e){this.view.state.field(Us)!=e&&this.view.dispatch({effects:Hs.of(e)})}},{eventObservers:{dragover(e){this.setDropPos(this.view.posAtCoords({x:e.clientX,y:e.clientY}))},dragleave(e){e.target!=this.view.contentDOM&&this.view.contentDOM.contains(e.relatedTarget)||this.setDropPos(null)},dragend(){this.setDropPos(null)},drop(){this.setDropPos(null)}}});function Gs(){return[Us,Ws]}function Ks(e,t,n,r,i){t.lastIndex=0;for(let a=e.iterRange(n,r),o=n,s;!a.next().done;o+=a.value.length)if(!a.lineBreak)for(;s=t.exec(a.value);)i(o+s.index,s)}function qs(e,t){let n=e.visibleRanges;if(n.length==1&&n[0].from==e.viewport.from&&n[0].to==e.viewport.to)return n;let r=[];for(let{from:i,to:a}of n)i=Math.max(e.state.doc.lineAt(i).from,i-t),a=Math.min(e.state.doc.lineAt(a).to,a+t),r.length&&r[r.length-1].to>=i?r[r.length-1].to=a:r.push({from:i,to:a});return r}var Js=class{constructor(e){let{regexp:t,decoration:n,decorate:r,boundary:i,maxLength:a=1e3}=e;if(!t.global)throw RangeError(`The regular expression given to MatchDecorator should have its 'g' flag set`);if(this.regexp=t,r)this.addMatch=(e,t,n,i)=>r(i,n,n+e[0].length,e,t);else if(typeof n==`function`)this.addMatch=(e,t,r,i)=>{let a=n(e,t,r);a&&i(r,r+e[0].length,a)};else if(n)this.addMatch=(e,t,r,i)=>i(r,r+e[0].length,n);else throw RangeError(`Either 'decorate' or 'decoration' should be provided to MatchDecorator`);this.boundary=i,this.maxLength=a}createDeco(e){let t=new Nt,n=t.add.bind(t);for(let{from:t,to:r}of qs(e,this.maxLength))Ks(e.state.doc,this.regexp,t,r,(t,r)=>this.addMatch(r,e,t,n));return t.finish()}updateDeco(e,t){let n=1e9,r=-1;return e.docChanged&&e.changes.iterChanges((t,i,a,o)=>{o>=e.view.viewport.from&&a<=e.view.viewport.to&&(n=Math.min(a,n),r=Math.max(o,r))}),e.viewportMoved||r-n>1e3?this.createDeco(e.view):r>-1?this.updateRange(e.view,t.map(e.changes),n,r):t}updateRange(e,t,n,r){for(let i of e.visibleRanges){let a=Math.max(i.from,n),o=Math.min(i.to,r);if(o>=a){let n=e.state.doc.lineAt(a),r=n.to<o?e.state.doc.lineAt(o):n,s=Math.max(i.from,n.from),c=Math.min(i.to,r.to);if(this.boundary){for(;a>n.from;a--)if(this.boundary.test(n.text[a-1-n.from])){s=a;break}for(;o<r.to;o++)if(this.boundary.test(r.text[o-r.from])){c=o;break}}let l=[],u,d=(e,t,n)=>l.push(n.range(e,t));if(n==r)for(this.regexp.lastIndex=s-n.from;(u=this.regexp.exec(n.text))&&u.index<c-n.from;)this.addMatch(u,e,u.index+n.from,d);else Ks(e.state.doc,this.regexp,s,c,(t,n)=>this.addMatch(n,e,t,d));t=t.update({filterFrom:s,filterTo:c,filter:(e,t)=>e<s||t>c,add:l})}}return t}},Ys=/x/.unicode==null?`g`:`gu`,Xs=RegExp(`[\0-\b
--­؜​‎‏\u2028\u2029‭‮⁦⁧⁩﻿￹-￼]`,Ys),Zs={0:`null`,7:`bell`,8:`backspace`,10:`newline`,11:`vertical tab`,13:`carriage return`,27:`escape`,8203:`zero width space`,8204:`zero width non-joiner`,8205:`zero width joiner`,8206:`left-to-right mark`,8207:`right-to-left mark`,8232:`line separator`,8237:`left-to-right override`,8238:`right-to-left override`,8294:`left-to-right isolate`,8295:`right-to-left isolate`,8297:`pop directional isolate`,8233:`paragraph separator`,65279:`zero width no-break space`,65532:`object replacement`},Qs=null;function $s(){if(Qs==null&&typeof document<`u`&&document.body){let e=document.body.style;Qs=(e.tabSize??e.MozTabSize)!=null}return Qs||!1}var ec=F.define({combine(e){let t=Tt(e,{render:null,specialChars:Xs,addSpecialChars:null});return(t.replaceTabs=!$s())&&(t.specialChars=RegExp(`	|`+t.specialChars.source,Ys)),t.addSpecialChars&&(t.specialChars=RegExp(t.specialChars.source+`|`+t.addSpecialChars.source,Ys)),t}});function tc(e={}){return[ec.of(e),rc()]}var nc=null;function rc(){return nc||=Zr.fromClass(class{constructor(e){this.view=e,this.decorations=H.none,this.decorationCache=Object.create(null),this.decorator=this.makeDecorator(e.state.facet(ec)),this.decorations=this.decorator.createDeco(e)}makeDecorator(e){return new Js({regexp:e.specialChars,decoration:(t,n,r)=>{let{doc:i}=n.state,a=M(t[0],0);if(a==9){let e=i.lineAt(r),t=n.state.tabSize,a=Wt(e.text,t,r-e.from);return H.replace({widget:new sc((t-a%t)*this.view.defaultCharacterWidth/this.view.scaleX)})}return this.decorationCache[a]||(this.decorationCache[a]=H.replace({widget:new oc(e,a)}))},boundary:e.replaceTabs?void 0:/[^]/})}update(e){let t=e.state.facet(ec);e.startState.facet(ec)==t?this.decorations=this.decorator.updateDeco(e,this.decorations):(this.decorator=this.makeDecorator(t),this.decorations=this.decorator.createDeco(e.view))}},{decorations:e=>e.decorations})}var ic=`•`;function ac(e){return e>=32?ic:e==10?`␤`:String.fromCharCode(9216+e)}var oc=class extends Tn{constructor(e,t){super(),this.options=e,this.code=t}eq(e){return e.code==this.code}toDOM(e){let t=ac(this.code),n=e.state.phrase(`Control character`)+` `+(Zs[this.code]||`0x`+this.code.toString(16)),r=this.options.render&&this.options.render(this.code,n,t);if(r)return r;let i=document.createElement(`span`);return i.textContent=t,i.title=n,i.setAttribute(`aria-label`,n),i.className=`cm-specialChar`,i}ignoreEvent(){return!1}},sc=class extends Tn{constructor(e){super(),this.width=e}eq(e){return e.width==this.width}toDOM(){let e=document.createElement(`span`);return e.textContent=`	`,e.className=`cm-tab`,e.style.width=this.width+`px`,e}ignoreEvent(){return!1}};function cc(){return uc}var lc=H.line({class:`cm-activeLine`}),uc=Zr.fromClass(class{constructor(e){this.decorations=this.getDeco(e)}update(e){(e.docChanged||e.selectionSet)&&(this.decorations=this.getDeco(e.view))}getDeco(e){let t=-1,n=[];for(let r of e.state.selection.ranges){let i=e.lineBlockAt(r.head);i.from>t&&(n.push(lc.range(i.from)),t=i.from)}return H.set(n)}},{decorations:e=>e.decorations}),dc=2e3;function fc(e,t,n){let r=Math.min(t.line,n.line),i=Math.max(t.line,n.line),a=[];if(t.off>dc||n.off>dc||t.col<0||n.col<0){let o=Math.min(t.off,n.off),s=Math.max(t.off,n.off);for(let t=r;t<=i;t++){let n=e.doc.line(t);n.length<=s&&a.push(P.range(n.from+o,n.to+s))}}else{let o=Math.min(t.col,n.col),s=Math.max(t.col,n.col);for(let t=r;t<=i;t++){let n=e.doc.line(t),r=Gt(n.text,o,e.tabSize,!0);if(r<0)a.push(P.cursor(n.to));else{let t=Gt(n.text,s,e.tabSize);a.push(P.range(n.from+r,n.from+t))}}}return a}function pc(e,t){let n=e.coordsAtPos(e.viewport.from);return n?Math.round(Math.abs((n.left-t)/e.defaultCharacterWidth)):-1}function mc(e,t){let n=e.posAtCoords({x:t.clientX,y:t.clientY},!1),r=e.state.doc.lineAt(n),i=n-r.from,a=i>dc?-1:i==r.length?pc(e,t.clientX):Wt(r.text,e.state.tabSize,n-r.from);return{line:r.number,col:a,off:i}}function hc(e,t){let n=mc(e,t),r=e.state.selection;return n?{update(e){if(e.docChanged){let t=e.changes.mapPos(e.startState.doc.line(n.line).from),i=e.state.doc.lineAt(t);n={line:i.number,col:n.col,off:Math.min(n.off,i.length)},r=r.map(e.changes)}},get(t,i,a){let o=mc(e,t);if(!o)return r;let s=fc(e.state,n,o);return s.length?a?P.create(s.concat(r.ranges)):P.create(s):r}}:null}function gc(e){let t=e?.eventFilter||(e=>e.altKey&&e.button==0);return q.mouseSelectionStyle.of((e,n)=>t(n)?hc(e,n):null)}var _c={Alt:[18,e=>!!e.altKey],Control:[17,e=>!!e.ctrlKey],Shift:[16,e=>!!e.shiftKey],Meta:[91,e=>!!e.metaKey]},vc={style:`cursor: crosshair`};function yc(e={}){let[t,n]=_c[e.key||`Alt`],r=Zr.fromClass(class{constructor(e){this.view=e,this.isDown=!1}set(e){this.isDown!=e&&(this.isDown=e,this.view.update([]))}},{eventObservers:{keydown(e){this.set(e.keyCode==t||n(e))},keyup(e){e.keyCode!=t&&n(e)||this.set(!1)},mousemove(e){this.set(n(e))}}});return[r,q.contentAttributes.of(e=>e.plugin(r)?.isDown?vc:null)]}var bc=`-10000px`,xc=class{constructor(e,t,n,r){this.facet=t,this.createTooltipView=n,this.removeTooltipView=r,this.input=e.state.facet(t),this.tooltips=this.input.filter(e=>e);let i=null;this.tooltipViews=this.tooltips.map(e=>i=n(e,i))}update(e,t){var n;let r=e.state.facet(this.facet),i=r.filter(e=>e);if(r===this.input){for(let t of this.tooltipViews)t.update&&t.update(e);return!1}let a=[],o=t?[]:null;for(let n=0;n<i.length;n++){let r=i[n],s=-1;if(r){for(let e=0;e<this.tooltips.length;e++){let t=this.tooltips[e];t&&t.create==r.create&&(s=e)}if(s<0)a[n]=this.createTooltipView(r,n?a[n-1]:null),o&&(o[n]=!!r.above);else{let r=a[n]=this.tooltipViews[s];o&&(o[n]=t[s]),r.update&&r.update(e)}}}for(let e of this.tooltipViews)a.indexOf(e)<0&&(this.removeTooltipView(e),(n=e.destroy)==null||n.call(e));return t&&(o.forEach((e,n)=>t[n]=e),t.length=o.length),this.input=r,this.tooltips=i,this.tooltipViews=a,!0}};function Sc(e){let t=e.dom.ownerDocument.documentElement,n=t.clientWidth,r=getComputedStyle(t);if(!/stable/.test(r.scrollbarGutter||``))return{left:0,right:n};let i=t.getBoundingClientRect(),a=e.win.scrollX;return{left:Math.max(0,i.left+a-parseFloat(r.marginLeft)),right:Math.min(n,i.right+a+parseFloat(r.marginRight))}}function Cc(e){let{left:t,right:n}=Sc(e);return{top:0,left:t,right:n,bottom:e.dom.ownerDocument.documentElement.clientHeight}}var wc=F.define({combine:e=>({position:V.ios?`absolute`:e.find(e=>e.position)?.position||`fixed`,parent:e.find(e=>e.parent)?.parent||null,tooltipSpace:e.find(e=>e.tooltipSpace)?.tooltipSpace||Cc})}),Tc=new WeakMap,Ec=Zr.fromClass(class{constructor(e){this.view=e,this.above=[],this.inView=!0,this.madeAbsolute=!1,this.lastTransaction=0,this.measureTimeout=-1;let t=e.state.facet(wc);this.position=t.position,this.parent=t.parent,this.classes=e.themeClasses,this.createContainer(),this.measureReq={read:this.readMeasure.bind(this),write:this.writeMeasure.bind(this),key:this},this.resizeObserver=typeof ResizeObserver==`function`?new ResizeObserver(()=>this.measureSoon()):null,this.manager=new xc(e,Ac,(e,t)=>this.createTooltip(e,t),e=>{this.resizeObserver&&this.resizeObserver.unobserve(e.dom),e.dom.remove()}),this.above=this.manager.tooltips.map(e=>!!e.above),this.intersectionObserver=typeof IntersectionObserver==`function`?new IntersectionObserver(e=>{Date.now()>this.lastTransaction-50&&e.length>0&&e[e.length-1].intersectionRatio<1&&this.measureSoon()},{threshold:[1]}):null,this.observeIntersection(),e.win.addEventListener(`resize`,this.measureSoon=this.measureSoon.bind(this)),this.maybeMeasure()}createContainer(){this.parent?(this.container=document.createElement(`div`),this.container.style.position=`relative`,this.container.className=this.view.themeClasses,this.parent.appendChild(this.container)):this.container=this.view.dom}observeIntersection(){if(this.intersectionObserver){this.intersectionObserver.disconnect();for(let e of this.manager.tooltipViews)this.intersectionObserver.observe(e.dom)}}measureSoon(){this.measureTimeout<0&&(this.measureTimeout=setTimeout(()=>{this.measureTimeout=-1,this.maybeMeasure()},50))}update(e){e.transactions.length&&(this.lastTransaction=Date.now());let t=this.manager.update(e,this.above);t&&this.observeIntersection();let n=t||e.geometryChanged,r=e.state.facet(wc);if(r.position!=this.position&&!this.madeAbsolute){this.position=r.position;for(let e of this.manager.tooltipViews)e.dom.style.position=this.position;n=!0}if(r.parent!=this.parent){this.parent&&this.container.remove(),this.parent=r.parent,this.createContainer();for(let e of this.manager.tooltipViews)this.container.appendChild(e.dom);n=!0}else this.parent&&this.view.themeClasses!=this.classes&&(this.classes=this.container.className=this.view.themeClasses);n&&this.maybeMeasure()}createTooltip(e,t){let n=e.create(this.view),r=t?t.dom:null;if(n.dom.classList.add(`cm-tooltip`),e.arrow&&!n.dom.querySelector(`.cm-tooltip > .cm-tooltip-arrow`)){let e=document.createElement(`div`);e.className=`cm-tooltip-arrow`,n.dom.appendChild(e)}return n.dom.style.position=this.position,n.dom.style.top=bc,n.dom.style.left=`0px`,this.container.insertBefore(n.dom,r),n.mount&&n.mount(this.view),this.resizeObserver&&this.resizeObserver.observe(n.dom),n}destroy(){var e,t,n;this.view.win.removeEventListener(`resize`,this.measureSoon);for(let t of this.manager.tooltipViews)t.dom.remove(),(e=t.destroy)==null||e.call(t);this.parent&&this.container.remove(),(t=this.resizeObserver)==null||t.disconnect(),(n=this.intersectionObserver)==null||n.disconnect(),clearTimeout(this.measureTimeout)}readMeasure(){let e=1,t=1,n=!1,r=0;if(this.position==`fixed`&&this.manager.tooltipViews.length){let{dom:e}=this.manager.tooltipViews[0];if(V.safari){if(e.style.top==bc&&e.style.left==`0px`){let t=e.getBoundingClientRect();n=Math.abs(t.top+1e4)>1||Math.abs(t.left)>1}}else n=!!e.offsetParent&&e.offsetParent!=this.container.ownerDocument.body}if(n||this.position==`absolute`){if(this.parent){let n=this.parent.getBoundingClientRect();n.width&&n.height&&(e=n.width/this.parent.offsetWidth,t=n.height/this.parent.offsetHeight)}else({scaleX:e,scaleY:t}=this.view.viewState)}else r=Sc(this.view).left;return{visible:Kn(this.view.scrollDOM.getBoundingClientRect(),ui(this.view)),parent:this.parent?this.container.getBoundingClientRect():this.view.dom.getBoundingClientRect(),pos:this.manager.tooltips.map((e,t)=>{let n=this.manager.tooltipViews[t];return n.getCoords?n.getCoords(e.pos):this.view.coordsAtPos(e.pos)}),size:this.manager.tooltipViews.map(({dom:e})=>e.getBoundingClientRect()),space:this.view.state.facet(wc).tooltipSpace(this.view),scaleX:e,scaleY:t,makeAbsolute:n,fixedLeft:r}}writeMeasure(e){if(e.makeAbsolute){this.madeAbsolute=!0,this.position=`absolute`;for(let e of this.manager.tooltipViews)e.dom.style.position=`absolute`}let{visible:t,space:n,scaleX:r,scaleY:i}=e,a=[];for(let o=0;o<this.manager.tooltips.length;o++){let s=this.manager.tooltips[o],c=this.manager.tooltipViews[o],{dom:l}=c,u=e.pos[o],d=e.size[o];if(!u||s.clip!==!1&&(u.bottom<=Math.max(t.top,n.top)||u.top>=Math.min(t.bottom,n.bottom)||u.right<Math.max(t.left,n.left)-.1||u.left>Math.min(t.right,n.right)+.1)){l.style.top=bc;continue}let f=s.arrow?c.dom.querySelector(`.cm-tooltip-arrow`):null,p=f?7:0,m=d.right-d.left,h=Tc.get(c)??d.bottom-d.top,g=c.offset||kc,_=this.view.textDirection==U.LTR,v=d.width>n.right-n.left?_?n.left:n.right-d.width:_?Math.max(n.left,Math.min(u.left-(f?14:0)+g.x,n.right-m)):Math.min(Math.max(n.left,u.left-m+(f?14:0)-g.x),n.right-m),y=this.above[o];!s.strictSide&&(y?u.top-h-p-g.y<n.top:u.bottom+h+p+g.y>n.bottom)&&y==n.bottom-u.bottom>u.top-n.top&&(y=this.above[o]=!y);let b=(y?u.top-n.top:n.bottom-u.bottom)-p;if(b<h&&c.resize!==!1){if(b<this.view.defaultLineHeight){l.style.top=bc;continue}Tc.set(c,h),l.style.height=(h=b)/i+`px`}else l.style.height&&(l.style.height=``);let x=y?u.top-h-p-g.y:u.bottom+p+g.y,S=v+m;if(c.overlap!==!0)for(let e of a)e.left<S&&e.right>v&&e.top<x+h&&e.bottom>x&&(x=y?e.top-h-2-p:e.bottom+p+2);if(this.position==`absolute`?(l.style.top=(x-e.parent.top)/i+`px`,Dc(l,(v-e.parent.left)/r)):(l.style.top=x/i+`px`,Dc(l,(v-e.fixedLeft)/r)),f){let e=u.left+(_?g.x:-g.x)-(v+14-7);f.style.left=e/r+`px`}c.overlap!==!0&&a.push({left:v,top:x,right:S,bottom:x+h}),l.classList.toggle(`cm-tooltip-above`,y),l.classList.toggle(`cm-tooltip-below`,!y),c.positioned&&c.positioned(e.space)}}maybeMeasure(){if(this.manager.tooltips.length&&(this.view.inView&&this.view.requestMeasure(this.measureReq),this.inView!=this.view.inView&&(this.inView=this.view.inView,!this.inView)))for(let e of this.manager.tooltipViews)e.dom.style.top=bc}},{eventObservers:{scroll(){this.maybeMeasure()}}});function Dc(e,t){let n=parseInt(e.style.left,10);(isNaN(n)||Math.abs(t-n)>1)&&(e.style.left=t+`px`)}var Oc=q.baseTheme({".cm-tooltip":{zIndex:500,boxSizing:`border-box`},"&light .cm-tooltip":{border:`1px solid #bbb`,backgroundColor:`#f5f5f5`},"&light .cm-tooltip-section:not(:first-child)":{borderTop:`1px solid #bbb`},"&dark .cm-tooltip":{backgroundColor:`#333338`,color:`white`},".cm-tooltip-arrow":{height:`7px`,width:`14px`,position:`absolute`,zIndex:-1,overflow:`hidden`,"&:before, &:after":{content:`''`,position:`absolute`,width:0,height:0,borderLeft:`7px solid transparent`,borderRight:`7px solid transparent`},".cm-tooltip-above &":{bottom:`-7px`,"&:before":{borderTop:`7px solid #bbb`},"&:after":{borderTop:`7px solid #f5f5f5`,bottom:`1px`}},".cm-tooltip-below &":{top:`-7px`,"&:before":{borderBottom:`7px solid #bbb`},"&:after":{borderBottom:`7px solid #f5f5f5`,top:`1px`}}},"&dark .cm-tooltip .cm-tooltip-arrow":{"&:before":{borderTopColor:`#333338`,borderBottomColor:`#333338`},"&:after":{borderTopColor:`transparent`,borderBottomColor:`transparent`}}}),kc={x:0,y:0},Ac=F.define({enables:[Ec,Oc]}),jc=F.define({combine:e=>e.reduce((e,t)=>e.concat(t),[])}),Mc=class e{static create(t){return new e(t)}constructor(e){this.view=e,this.mounted=!1,this.dom=document.createElement(`div`),this.dom.classList.add(`cm-tooltip-hover`),this.manager=new xc(e,jc,(e,t)=>this.createHostedView(e,t),e=>e.dom.remove())}createHostedView(e,t){let n=e.create(this.view);return n.dom.classList.add(`cm-tooltip-section`),this.dom.insertBefore(n.dom,t?t.dom.nextSibling:this.dom.firstChild),this.mounted&&n.mount&&n.mount(this.view),n}mount(e){for(let t of this.manager.tooltipViews)t.mount&&t.mount(e);this.mounted=!0}positioned(e){for(let t of this.manager.tooltipViews)t.positioned&&t.positioned(e)}update(e){this.manager.update(e)}destroy(){var e;for(let t of this.manager.tooltipViews)(e=t.destroy)==null||e.call(t)}passProp(e){let t;for(let n of this.manager.tooltipViews){let r=n[e];if(r!==void 0){if(t===void 0)t=r;else if(t!==r)return}}return t}get offset(){return this.passProp(`offset`)}get getCoords(){return this.passProp(`getCoords`)}get overlap(){return this.passProp(`overlap`)}get resize(){return this.passProp(`resize`)}},Nc=Ac.compute([jc],e=>{let t=e.facet(jc);return t.length===0?null:{pos:Math.min(...t.map(e=>e.pos)),end:Math.max(...t.map(e=>e.end??e.pos)),create:Mc.create,above:t[0].above,arrow:t.some(e=>e.arrow)}}),Pc=F.define(),Fc=class{constructor(e,t,n,r,i,a){this.view=e,this.source=t,this.field=n,this.locked=r,this.setHover=i,this.hoverTime=a,this.hoverTimeout=-1,this.restartTimeout=-1,this.pending=null,this.lastMove={x:0,y:0,target:e.dom,time:0},this.checkHover=this.checkHover.bind(this),e.dom.addEventListener(`mouseleave`,this.mouseleave=this.mouseleave.bind(this)),e.dom.addEventListener(`mousemove`,this.mousemove=this.mousemove.bind(this))}update(e){this.pending&&(this.pending=null,clearTimeout(this.restartTimeout),this.restartTimeout=setTimeout(()=>this.startHover(),20))}get active(){return this.view.state.field(this.field)}checkHover(){if(this.hoverTimeout=-1,this.active.length)return;let e=Date.now()-this.lastMove.time;e<this.hoverTime?this.hoverTimeout=setTimeout(this.checkHover,this.hoverTime-e):this.startHover()}startHover(){clearTimeout(this.restartTimeout);let{view:e,lastMove:t}=this,n=e.docView.tile.nearest(t.target);if(!n)return;let r,i=1;if(n.isWidget())r=n.posAtStart;else{if(r=e.posAtCoords(t),r==null)return;let n=e.coordsAtPos(r);if(!n||t.y<n.top||t.y>n.bottom)return;let a=e.bidiSpans(e.state.doc.lineAt(r)).find(e=>e.from<=r&&e.to>=r),o=a&&a.dir==U.RTL?-1:1;i=t.x<n.left?-o:o;let s=i<0?r?e.coordsForChar(r-1):null:r<e.state.doc.length?e.coordsForChar(r):null,c=Math.max(s?s.right-s.left:0,e.defaultCharacterWidth);if(t.x<n.left-c||t.x>n.right+c)return}this.activateHover(e,r,i)}activateHover(e,t,n,r){let i=this.source(e,t,n),a=t=>{if(t&&(!Array.isArray(t)||t.length)){let n=Array.isArray(t)?t:[t];r&&this.locked.set(n,r),e.dispatch({effects:this.setHover.of(n)})}};if(i&&`then`in i){let n=this.pending={pos:t};i.then(e=>{this.pending==n&&(this.pending=null,a(e))},t=>qr(e.state,t,`hover tooltip`))}else a(i)}get tooltip(){let e=this.view.plugin(Ec),t=e?e.manager.tooltips.findIndex(e=>e.create==Mc.create):-1;return t>-1?e.manager.tooltipViews[t]:null}mousemove(e){this.lastMove={x:e.clientX,y:e.clientY,target:e.target,time:Date.now()},this.hoverTimeout<0&&(this.hoverTimeout=setTimeout(this.checkHover,this.hoverTime));let{active:t,tooltip:n}=this;if(t.length&&!this.locked.has(t)&&n&&!Lc(n.dom,e)||this.pending){let{pos:n}=t[0]||this.pending,r=t[0]?.end??n;(n==r?this.view.posAtCoords(this.lastMove)!=n:!Rc(this.view,n,r,e.clientX,e.clientY))&&(this.view.dispatch({effects:this.setHover.of([])}),this.pending=null)}}mouseleave(e){clearTimeout(this.hoverTimeout),this.hoverTimeout=-1;let{active:t}=this;if(t.length&&!this.locked.has(t)){let{tooltip:t}=this;t&&t.dom.contains(e.relatedTarget)?this.watchTooltipLeave(t.dom):this.view.dispatch({effects:this.setHover.of([])})}}watchTooltipLeave(e){let t=n=>{e.removeEventListener(`mouseleave`,t);let{active:r}=this;r.length&&!this.locked.has(r)&&!this.view.dom.contains(n.relatedTarget)&&this.view.dispatch({effects:this.setHover.of([])})};e.addEventListener(`mouseleave`,t)}destroy(){clearTimeout(this.hoverTimeout),clearTimeout(this.restartTimeout),this.view.dom.removeEventListener(`mouseleave`,this.mouseleave),this.view.dom.removeEventListener(`mousemove`,this.mousemove)}},Ic=4;function Lc(e,t){let{left:n,right:r,top:i,bottom:a}=e.getBoundingClientRect(),o;if(o=e.querySelector(`.cm-tooltip-arrow`)){let e=o.getBoundingClientRect();i=Math.min(e.top,i),a=Math.max(e.bottom,a)}return t.clientX>=n-Ic&&t.clientX<=r+Ic&&t.clientY>=i-Ic&&t.clientY<=a+Ic}function Rc(e,t,n,r,i,a){let o=e.scrollDOM.getBoundingClientRect(),s=e.documentTop+e.documentPadding.top+e.contentHeight;if(o.left>r||o.right<r||o.top>i||Math.min(o.bottom,s)<i)return!1;let c=e.posAtCoords({x:r,y:i},!1);return c>=t&&c<=n}function zc(e,t={}){let n=I.define(),r=new WeakMap,i=Ge.define({create(){return[]},update(e,a){let o=r.get(e);if(e.length&&(t.hideOnChange&&(a.docChanged||a.selection)||o&&o(a)?e=[]:t.hideOn&&(e=e.filter(e=>!t.hideOn(a,e)))),a.docChanged&&e.length){let t=[];for(let n of e){let e=a.changes.mapPos(n.pos,-1,N.TrackDel);if(e!=null){let r=Object.assign(Object.create(null),n);r.pos=e,r.end!=null&&(r.end=a.changes.mapPos(r.end)),t.push(r)}}e=t}for(let t of a.effects)t.is(n)&&(e=t.value,o=void 0),(t.is(Hc)&&!t.value||t.value==i)&&(e=[]);return e.length&&o&&r.set(e,o),e},provide:e=>jc.from(e)}),a=Zr.define(a=>new Fc(a,e,i,r,n,t.hoverTime||300));return{active:i,extension:[i,a,Pc.of(a),Nc]}}function Bc(e,t,n,r={}){let i=e.state.facet(Pc).map(t=>e.plugin(t)).filter(e=>!!e);if(r.tooltip&&r.tooltip.active){let e=i.find(e=>e.field==r.tooltip.active);e&&(i=[e])}for(let a of i)a.activateHover(e,t,n,r.until??(()=>!1))}function Vc(e,t){let n=e.plugin(Ec);if(!n)return null;let r=n.manager.tooltips.indexOf(t);return r<0?null:n.manager.tooltipViews[r]}var Hc=I.define(),Uc=F.define({combine(e){let t,n;for(let r of e)t||=r.topContainer,n||=r.bottomContainer;return{topContainer:t,bottomContainer:n}}});function Wc(e,t){let n=e.plugin(Gc),r=n?n.specs.indexOf(t):-1;return r>-1?n.panels[r]:null}var Gc=Zr.fromClass(class{constructor(e){this.input=e.state.facet(Jc),this.specs=this.input.filter(e=>e),this.panels=this.specs.map(t=>t(e));let t=e.state.facet(Uc);this.top=new Kc(e,!0,t.topContainer),this.bottom=new Kc(e,!1,t.bottomContainer),this.top.sync(this.panels.filter(e=>e.top)),this.bottom.sync(this.panels.filter(e=>!e.top));for(let e of this.panels)e.dom.classList.add(`cm-panel`),e.mount&&e.mount()}update(e){let t=e.state.facet(Uc);this.top.container!=t.topContainer&&(this.top.sync([]),this.top=new Kc(e.view,!0,t.topContainer)),this.bottom.container!=t.bottomContainer&&(this.bottom.sync([]),this.bottom=new Kc(e.view,!1,t.bottomContainer)),this.top.syncClasses(),this.bottom.syncClasses();let n=e.state.facet(Jc);if(n!=this.input){let t=n.filter(e=>e),r=[],i=[],a=[],o=[];for(let n of t){let t=this.specs.indexOf(n),s;t<0?(s=n(e.view),o.push(s)):(s=this.panels[t],s.update&&s.update(e)),r.push(s),(s.top?i:a).push(s)}this.specs=t,this.panels=r,this.top.sync(i),this.bottom.sync(a);for(let e of o)e.dom.classList.add(`cm-panel`),e.mount&&e.mount()}else for(let t of this.panels)t.update&&t.update(e)}destroy(){this.top.sync([]),this.bottom.sync([])}},{provide:e=>q.coveredMargins.of(t=>{let n=t.plugin(e);if(!n)return null;let r,i,a;return n.top.dom&&!n.top.container&&(r=n.top.dom.getBoundingClientRect().bottom,a=n.top.dom),n.bottom.dom&&!n.bottom.container&&(i=n.bottom.dom.getBoundingClientRect().top,a=n.bottom.dom),a?{top:r,bottom:i,elt:a}:null})}),Kc=class{constructor(e,t,n){this.view=e,this.top=t,this.container=n,this.dom=void 0,this.classes=``,this.panels=[],this.syncClasses()}sync(e){for(let t of this.panels)t.destroy&&e.indexOf(t)<0&&t.destroy();this.panels=e,this.syncDOM()}syncDOM(){if(this.panels.length==0){this.dom&&=(this.dom.remove(),void 0);return}if(!this.dom){this.dom=document.createElement(`div`),this.dom.className=this.top?`cm-panels cm-panels-top`:`cm-panels cm-panels-bottom`;let e=this.container||this.view.dom;e.insertBefore(this.dom,this.top?e.firstChild:null)}let e=this.dom.firstChild;for(let t of this.panels)if(t.dom.parentNode==this.dom){for(;e!=t.dom;)e=qc(e);e=e.nextSibling}else this.dom.insertBefore(t.dom,e);for(;e;)e=qc(e)}syncClasses(){if(this.container&&this.classes!=this.view.themeClasses){for(let e of this.classes.split(` `))e&&this.container.classList.remove(e);for(let e of(this.classes=this.view.themeClasses).split(` `))e&&this.container.classList.add(e)}}};function qc(e){let t=e.nextSibling;return e.remove(),t}var Jc=F.define({enables:Gc});function Yc(e,t){let n,r=new Promise(e=>n=e),i=e=>el(e,t,n);e.state.field(Zc,!1)?e.dispatch({effects:Qc.of(i)}):e.dispatch({effects:I.appendConfig.of(Zc.init(()=>[i]))});let a=$c.of(i);return{close:a,result:r.then(t=>((e.win.queueMicrotask||(t=>e.win.setTimeout(t,10)))(()=>{e.state.field(Zc).indexOf(i)>-1&&e.dispatch({effects:a})}),t))}}function Xc(e,t){let n=e.state.field(Zc,!1)||[];for(let r of n){let n=Wc(e,r);if(n&&n.dom.classList.contains(t))return n}return null}var Zc=Ge.define({create(){return[]},update(e,t){for(let n of t.effects)n.is(Qc)?e=[n.value].concat(e):n.is($c)&&(e=e.filter(e=>e!=n.value));return e},provide:e=>Jc.computeN([e],t=>t.field(e))}),Qc=I.define(),$c=I.define();function el(e,t,n){let r=t.content?t.content(e,()=>s(null)):null;if(!r){if(r=B(`form`),t.input){let e=B(`input`,t.input);/^(text|password|number|email|tel|url)$/.test(e.type)&&e.classList.add(`cm-textfield`),e.name||=`input`,r.appendChild(B(`label`,(t.label||``)+`: `,e))}else r.appendChild(document.createTextNode(t.label||``));r.appendChild(document.createTextNode(` `)),r.appendChild(B(`button`,{class:`cm-button`,type:`submit`},t.submitLabel||`OK`))}let i=r.nodeName==`FORM`?[r]:r.querySelectorAll(`form`);for(let e=0;e<i.length;e++){let t=i[e];t.addEventListener(`keydown`,e=>{e.keyCode==27?(e.preventDefault(),s(null)):e.keyCode==13&&(e.preventDefault(),s(t))}),t.addEventListener(`submit`,e=>{e.preventDefault(),s(t)})}let a=B(`div`,r,B(`button`,{onclick:()=>s(null),"aria-label":e.state.phrase(`close`),class:`cm-dialog-close`,type:`button`},[`×`]));t.class&&(a.className=t.class),a.classList.add(`cm-dialog`);let o=typeof t.focus==`string`?r.querySelector(t.focus):t.focus?r.querySelector(`input`)||r.querySelector(`button`):null;function s(t){a.contains(a.ownerDocument.activeElement)&&e.focus(),n(t)}return{dom:a,top:t.top,mount:()=>{o&&(`select`in o?o.select():`focus`in o&&o.focus())},destroy:()=>n(null)}}var tl=class extends Et{compare(e){return this==e||this.constructor==e.constructor&&this.eq(e)}eq(e){return!1}destroy(e){}};tl.prototype.elementClass=``,tl.prototype.toDOM=void 0,tl.prototype.mapMode=N.TrackBefore,tl.prototype.startSide=tl.prototype.endSide=-1,tl.prototype.point=!0;var nl=F.define(),rl=F.define(),il={class:``,renderEmptyElements:!1,elementStyle:``,markers:()=>z.empty,lineMarker:()=>null,widgetMarker:()=>null,lineMarkerChange:null,initialSpacer:null,updateSpacer:null,domEventHandlers:{},side:`before`},al=F.define();function ol(e){return[cl(),al.of({...il,...e})]}var sl=F.define({combine:e=>e.some(e=>e)});function cl(e){let t=[ll];return e&&e.fixed===!1&&t.push(sl.of(!0)),t}var ll=Zr.fromClass(class{constructor(e){this.view=e,this.domAfter=null,this.prevViewport=e.viewport,this.dom=document.createElement(`div`),this.dom.className=`cm-gutters cm-gutters-before`,this.dom.setAttribute(`aria-hidden`,`true`),this.dom.style.minHeight=this.view.contentHeight/this.view.scaleY+`px`,this.gutters=e.state.facet(al).map(t=>new pl(e,t)),this.fixed=!e.state.facet(sl);for(let e of this.gutters)e.config.side==`after`?this.getDOMAfter().appendChild(e.dom):this.dom.appendChild(e.dom);this.fixed&&(this.dom.style.position=`sticky`),this.syncGutters(!1),e.scrollDOM.insertBefore(this.dom,e.contentDOM)}getDOMAfter(){return this.domAfter||(this.domAfter=document.createElement(`div`),this.domAfter.className=`cm-gutters cm-gutters-after`,this.domAfter.setAttribute(`aria-hidden`,`true`),this.domAfter.style.minHeight=this.view.contentHeight/this.view.scaleY+`px`,this.domAfter.style.position=this.fixed?`sticky`:``,this.view.scrollDOM.appendChild(this.domAfter)),this.domAfter}update(e){if(this.updateGutters(e)){let t=this.prevViewport,n=e.view.viewport,r=Math.min(t.to,n.to)-Math.max(t.from,n.from);this.syncGutters(r<(n.to-n.from)*.8)}if(e.geometryChanged){let e=this.view.contentHeight/this.view.scaleY+`px`;this.dom.style.minHeight=e,this.domAfter&&(this.domAfter.style.minHeight=e)}this.view.state.facet(sl)!=!this.fixed&&(this.fixed=!this.fixed,this.dom.style.position=this.fixed?`sticky`:``,this.domAfter&&(this.domAfter.style.position=this.fixed?`sticky`:``)),this.prevViewport=e.view.viewport}syncGutters(e){let t=this.dom.nextSibling;e&&(this.dom.remove(),this.domAfter&&this.domAfter.remove());let n=z.iter(this.view.state.facet(nl),this.view.viewport.from),r=[],i=this.gutters.map(e=>new fl(e,this.view.viewport,-this.view.documentPadding.top));for(let e of this.view.viewportLineBlocks)if(r.length&&(r=[]),Array.isArray(e.type)){let t=!0;for(let a of e.type)if(a.type==En.Text&&t){dl(n,r,a.from);for(let e of i)e.line(this.view,a,r);t=!1}else if(a.widget)for(let e of i)e.widget(this.view,a)}else if(e.type==En.Text){dl(n,r,e.from);for(let t of i)t.line(this.view,e,r)}else if(e.widget)for(let t of i)t.widget(this.view,e);for(let e of i)e.finish();e&&(this.view.scrollDOM.insertBefore(this.dom,t),this.domAfter&&this.view.scrollDOM.appendChild(this.domAfter))}updateGutters(e){let t=e.startState.facet(al),n=e.state.facet(al),r=e.docChanged||e.heightChanged||e.viewportChanged||!z.eq(e.startState.facet(nl),e.state.facet(nl),e.view.viewport.from,e.view.viewport.to);if(t==n)for(let t of this.gutters)t.update(e)&&(r=!0);else{r=!0;let i=[];for(let r of n){let n=t.indexOf(r);n<0?i.push(new pl(this.view,r)):(this.gutters[n].update(e),i.push(this.gutters[n]))}for(let e of this.gutters)e.dom.remove(),i.indexOf(e)<0&&e.destroy();for(let e of i)e.config.side==`after`?this.getDOMAfter().appendChild(e.dom):this.dom.appendChild(e.dom);this.gutters=i}return r}destroy(){for(let e of this.gutters)e.destroy();this.dom.remove(),this.domAfter&&this.domAfter.remove()}},{provide:e=>q.coveredMargins.of(t=>{let n=t.plugin(e);if(!n||n.gutters.length==0||!n.fixed)return null;let r=n.dom.getBoundingClientRect(),i=n.domAfter?.getBoundingClientRect();return t.textDirection==U.LTR?{left:r.right,right:i?.left,elt:n.dom}:{right:r.left,left:i?.right,elt:n.dom}})});function ul(e){return Array.isArray(e)?e:[e]}function dl(e,t,n){for(;e.value&&e.from<=n;)e.from==n&&t.push(e.value),e.next()}var fl=class{constructor(e,t,n){this.gutter=e,this.height=n,this.i=0,this.cursor=z.iter(e.markers,t.from)}addElement(e,t,n){let{gutter:r}=this,i=(t.top-this.height)/e.scaleY,a=t.height/e.scaleY;if(this.i==r.elements.length){let t=new ml(e,a,i,n);r.elements.push(t),r.dom.appendChild(t.dom)}else r.elements[this.i].update(e,a,i,n);this.height=t.bottom,this.i++}line(e,t,n){let r=[];dl(this.cursor,r,t.from),n.length&&(r=r.concat(n));let i=this.gutter.config.lineMarker(e,t,r);i&&r.unshift(i);let a=this.gutter;(r.length!=0||a.config.renderEmptyElements)&&this.addElement(e,t,r)}widget(e,t){let n=this.gutter.config.widgetMarker(e,t.widget,t),r=n?[n]:null;for(let n of e.state.facet(rl)){let i=n(e,t.widget,t);i&&(r||=[]).push(i)}r&&this.addElement(e,t,r)}finish(){let e=this.gutter;for(;e.elements.length>this.i;){let t=e.elements.pop();e.dom.removeChild(t.dom),t.destroy()}}},pl=class{constructor(e,t){this.view=e,this.config=t,this.elements=[],this.spacer=null,this.dom=document.createElement(`div`),this.dom.className=`cm-gutter`+(this.config.class?` `+this.config.class:``);for(let n in t.domEventHandlers)this.dom.addEventListener(n,r=>{let i=r.target,a;if(i!=this.dom&&this.dom.contains(i)){for(;i.parentNode!=this.dom;)i=i.parentNode;let e=i.getBoundingClientRect();a=(e.top+e.bottom)/2}else a=r.clientY;let o=e.lineBlockAtHeight(a-e.documentTop);t.domEventHandlers[n](e,o,r)&&r.preventDefault()});this.markers=ul(t.markers(e)),t.initialSpacer&&(this.spacer=new ml(e,0,0,[t.initialSpacer(e)]),this.dom.appendChild(this.spacer.dom),this.spacer.dom.style.cssText+=`visibility: hidden; pointer-events: none`)}update(e){let t=this.markers;if(this.markers=ul(this.config.markers(e.view)),this.spacer&&this.config.updateSpacer){let t=this.config.updateSpacer(this.spacer.markers[0],e);t!=this.spacer.markers[0]&&this.spacer.update(e.view,0,0,[t])}let n=e.view.viewport;return!z.eq(this.markers,t,n.from,n.to)||(this.config.lineMarkerChange?this.config.lineMarkerChange(e):!1)}destroy(){for(let e of this.elements)e.destroy()}},ml=class{constructor(e,t,n,r){this.height=-1,this.above=0,this.markers=[],this.dom=document.createElement(`div`),this.dom.className=`cm-gutterElement`,this.update(e,t,n,r)}update(e,t,n,r){this.height!=t&&(this.height=t,this.dom.style.height=t+`px`),this.above!=n&&(this.dom.style.marginTop=(this.above=n)?n+`px`:``),hl(this.markers,r)||this.setMarkers(e,r)}setMarkers(e,t){let n=`cm-gutterElement`,r=this.dom.firstChild;for(let i=0,a=0;;){let o=a,s=i<t.length?t[i++]:null,c=!1;if(s){let e=s.elementClass;e&&(n+=` `+e);for(let e=a;e<this.markers.length;e++)if(this.markers[e].compare(s)){o=e,c=!0;break}}else o=this.markers.length;for(;a<o;){let e=this.markers[a++];if(e.toDOM){e.destroy(r);let t=r.nextSibling;r.remove(),r=t}}if(!s)break;s.toDOM&&(c?r=r.nextSibling:this.dom.insertBefore(s.toDOM(e),r)),c&&a++}this.dom.className=n,this.markers=t}destroy(){this.setMarkers(null,[])}};function hl(e,t){if(e.length!=t.length)return!1;for(let n=0;n<e.length;n++)if(!e[n].compare(t[n]))return!1;return!0}var gl=F.define(),_l=F.define(),vl=F.define({combine(e){return Tt(e,{formatNumber:String,domEventHandlers:{}},{domEventHandlers(e,t){let n=Object.assign({},e);for(let e in t){let r=n[e],i=t[e];n[e]=r?(e,t,n)=>r(e,t,n)||i(e,t,n):i}return n}})}}),yl=class extends tl{constructor(e){super(),this.number=e}eq(e){return this.number==e.number}toDOM(){return document.createTextNode(this.number)}};function bl(e,t){return e.state.facet(vl).formatNumber(t,e.state)}var xl=al.compute([vl],e=>({class:`cm-lineNumbers`,renderEmptyElements:!1,markers(e){return e.state.facet(gl)},lineMarker(e,t,n){return n.some(e=>e.toDOM)?null:new yl(bl(e,e.state.doc.lineAt(t.from).number))},widgetMarker:(e,t,n)=>{for(let r of e.state.facet(_l)){let i=r(e,t,n);if(i)return i}return null},lineMarkerChange:e=>e.startState.facet(vl)!=e.state.facet(vl),initialSpacer(e){return new yl(bl(e,Cl(e.state.doc.lines)))},updateSpacer(e,t){let n=bl(t.view,Cl(t.view.state.doc.lines));return n==e.number?e:new yl(n)},domEventHandlers:e.facet(vl).domEventHandlers,side:`before`}));function Sl(e={}){return[vl.of(e),cl(),xl]}function Cl(e){let t=9;for(;t<e;)t=t*10+9;return t}var wl=new class extends tl{constructor(){super(...arguments),this.elementClass=`cm-activeLineGutter`}},Tl=nl.compute([`selection`],e=>{let t=[],n=-1;for(let r of e.selection.ranges){let i=e.doc.lineAt(r.head).from;i>n&&(n=i,t.push(wl.range(i)))}return z.of(t)});function El(){return Tl}var Dl=1024,Ol=0,kl=class{constructor(e,t){this.from=e,this.to=t}},J=class{constructor(e={}){this.id=Ol++,this.perNode=!!e.perNode,this.deserialize=e.deserialize||(()=>{throw Error(`This node type doesn't define a deserialize function`)}),this.combine=e.combine||null}add(e){if(this.perNode)throw RangeError(`Can't add per-node props to node types`);return typeof e!=`function`&&(e=Ml.match(e)),t=>{let n=e(t);return n===void 0?null:[this,n]}}};J.closedBy=new J({deserialize:e=>e.split(` `)}),J.openedBy=new J({deserialize:e=>e.split(` `)}),J.group=new J({deserialize:e=>e.split(` `)}),J.isolate=new J({deserialize:e=>{if(e&&e!=`rtl`&&e!=`ltr`&&e!=`auto`)throw RangeError(`Invalid value for isolate: `+e);return e||`auto`}}),J.contextHash=new J({perNode:!0}),J.lookAhead=new J({perNode:!0}),J.mounted=new J({perNode:!0});var Al=class{constructor(e,t,n,r=!1){this.tree=e,this.overlay=t,this.parser=n,this.bracketed=r}static get(e){return e&&e.props&&e.props[J.mounted.id]}},jl=Object.create(null),Ml=class e{constructor(e,t,n,r=0){this.name=e,this.props=t,this.id=n,this.flags=r}static define(t){let n=t.props&&t.props.length?Object.create(null):jl,r=+!!t.top|(t.skipped?2:0)|(t.error?4:0)|(t.name==null?8:0),i=new e(t.name||``,n,t.id,r);if(t.props){for(let e of t.props)if(Array.isArray(e)||(e=e(i)),e){if(e[0].perNode)throw RangeError(`Can't store a per-node prop on a node type`);n[e[0].id]=e[1]}}return i}prop(e){return this.props[e.id]}get isTop(){return(this.flags&1)>0}get isSkipped(){return(this.flags&2)>0}get isError(){return(this.flags&4)>0}get isAnonymous(){return(this.flags&8)>0}is(e){if(typeof e==`string`){if(this.name==e)return!0;let t=this.prop(J.group);return t?t.indexOf(e)>-1:!1}return this.id==e}static match(e){let t=Object.create(null);for(let n in e)for(let r of n.split(` `))t[r]=e[n];return e=>{for(let n=e.prop(J.group),r=-1;r<(n?n.length:0);r++){let i=t[r<0?e.name:n[r]];if(i)return i}}}};Ml.none=new Ml(``,Object.create(null),0,8);var Nl=class e{constructor(e){this.types=e;for(let t=0;t<e.length;t++)if(e[t].id!=t)throw RangeError(`Node type ids should correspond to array positions when creating a node set`)}extend(...t){let n=[];for(let e of this.types){let r=null;for(let n of t){let t=n(e);if(t){r||=Object.assign({},e.props);let n=t[1],i=t[0];i.combine&&i.id in r&&(n=i.combine(r[i.id],n)),r[i.id]=n}}n.push(r?new Ml(e.name,r,e.id,e.flags):e)}return new e(n)}},Pl=new WeakMap,Fl=new WeakMap,Il;(function(e){e[e.ExcludeBuffers=1]=`ExcludeBuffers`,e[e.IncludeAnonymous=2]=`IncludeAnonymous`,e[e.IgnoreMounts=4]=`IgnoreMounts`,e[e.IgnoreOverlays=8]=`IgnoreOverlays`,e[e.EnterBracketed=16]=`EnterBracketed`})(Il||={});var Y=class e{constructor(e,t,n,r,i){if(this.type=e,this.children=t,this.positions=n,this.length=r,this.props=null,i&&i.length){this.props=Object.create(null);for(let[e,t]of i)this.props[typeof e==`number`?e:e.id]=t}}toString(){let e=Al.get(this);if(e&&!e.overlay)return e.tree.toString();let t=``;for(let e of this.children){let n=e.toString();n&&(t&&(t+=`,`),t+=n)}return this.type.name?(/\W/.test(this.type.name)&&!this.type.isError?JSON.stringify(this.type.name):this.type.name)+(t.length?`(`+t+`)`:``):t}cursor(e=0){return new Xl(this.topNode,e)}cursorAt(e,t=0,n=0){let r=new Xl(Pl.get(this)||this.topNode);return r.moveTo(e,t),Pl.set(this,r._tree),r}get topNode(){return new Hl(this,0,0,null)}resolve(e,t=0){let n=Bl(Pl.get(this)||this.topNode,e,t,!1);return Pl.set(this,n),n}resolveInner(e,t=0){let n=Bl(Fl.get(this)||this.topNode,e,t,!0);return Fl.set(this,n),n}resolveStack(e,t=0){return Yl(this,e,t)}iterate(e){let{enter:t,leave:n,from:r=0,to:i=this.length}=e,a=e.mode||0,o=(a&Il.IncludeAnonymous)>0;for(let e=this.cursor(a|Il.IncludeAnonymous);;){let a=!1;if(e.from<=i&&e.to>=r&&(!o&&e.type.isAnonymous||t(e)!==!1)){if(e.firstChild())continue;a=!0}for(;a&&n&&(o||!e.type.isAnonymous)&&n(e),!e.nextSibling();){if(!e.parent())return;a=!0}}}prop(e){return e.perNode?this.props?this.props[e.id]:void 0:this.type.prop(e)}get propValues(){let e=[];if(this.props)for(let t in this.props)e.push([+t,this.props[t]]);return e}balance(t={}){return this.children.length<=8?this:tu(Ml.none,this.children,this.positions,0,this.children.length,0,this.length,(t,n,r)=>new e(this.type,t,n,r,this.propValues),t.makeTree||((t,n,r)=>new e(Ml.none,t,n,r)))}static build(e){return Ql(e)}};Y.empty=new Y(Ml.none,[],[],0);var Ll=class e{constructor(e,t){this.buffer=e,this.index=t}get id(){return this.buffer[this.index-4]}get start(){return this.buffer[this.index-3]}get end(){return this.buffer[this.index-2]}get size(){return this.buffer[this.index-1]}get pos(){return this.index}next(){this.index-=4}fork(){return new e(this.buffer,this.index)}},Rl=class e{constructor(e,t,n){this.buffer=e,this.length=t,this.set=n}get type(){return Ml.none}toString(){let e=[];for(let t=0;t<this.buffer.length;)e.push(this.childString(t)),t=this.buffer[t+3];return e.join(`,`)}childString(e){let t=this.buffer[e],n=this.buffer[e+3],r=this.set.types[t],i=r.name;if(/\W/.test(i)&&!r.isError&&(i=JSON.stringify(i)),e+=4,n==e)return i;let a=[];for(;e<n;)a.push(this.childString(e)),e=this.buffer[e+3];return i+`(`+a.join(`,`)+`)`}findChild(e,t,n,r,i){let{buffer:a}=this,o=-1;for(let s=e;s!=t&&!(zl(i,r,a[s+1],a[s+2])&&(o=s,n>0));s=a[s+3]);return o}slice(t,n,r){let i=this.buffer,a=new Uint16Array(n-t),o=0;for(let e=t,s=0;e<n;){a[s++]=i[e++],a[s++]=i[e++]-r;let n=a[s++]=i[e++]-r;a[s++]=i[e++]-t,o=Math.max(o,n)}return new e(a,o,this.set)}};function zl(e,t,n,r){switch(e){case-2:return n<t;case-1:return r>=t&&n<t;case 0:return n<t&&r>t;case 1:return n<=t&&r>t;case 2:return r>t;case 4:return!0}}function Bl(e,t,n,r){for(;e.from==e.to||(n<1?e.from>=t:e.from>t)||(n>-1?e.to<=t:e.to<t);){let t=!r&&e instanceof Hl&&e.index<0?null:e.parent;if(!t)return e;e=t}let i=r?0:Il.IgnoreOverlays;if(r)for(let r=e,a=r.parent;a;r=a,a=r.parent)r instanceof Hl&&r.index<0&&a.enter(t,n,i)?.from!=r.from&&(e=a);for(;;){let r=e.enter(t,n,i);if(!r)return e;e=r}}var Vl=class{cursor(e=0){return new Xl(this,e)}getChild(e,t=null,n=null){let r=Ul(this,e,t,n);return r.length?r[0]:null}getChildren(e,t=null,n=null){return Ul(this,e,t,n)}resolve(e,t=0){return Bl(this,e,t,!1)}resolveInner(e,t=0){return Bl(this,e,t,!0)}matchContext(e){return Wl(this.parent,e)}enterUnfinishedNodesBefore(e){let t=this.childBefore(e),n=this;for(;t;){let e=t.lastChild;if(!e||e.to!=t.to)break;e.type.isError&&e.from==e.to?(n=t,t=e.prevSibling):t=e}return n}get node(){return this}get next(){return this.parent}},Hl=class e extends Vl{constructor(e,t,n,r){super(),this._tree=e,this.from=t,this.index=n,this._parent=r}get type(){return this._tree.type}get name(){return this._tree.type.name}get to(){return this.from+this._tree.length}nextChild(t,n,r,i,a=0){for(let o=this;;){for(let{children:s,positions:c}=o._tree,l=n>0?s.length:-1;t!=l;t+=n){let l=s[t],u=c[t]+o.from,d;if(a&Il.EnterBracketed&&l instanceof Y&&(d=Al.get(l))&&!d.overlay&&d.bracketed&&r>=u&&r<=u+l.length||zl(i,r,u,u+l.length)){if(l instanceof Rl){if(a&Il.ExcludeBuffers)continue;let e=l.findChild(0,l.buffer.length,n,r-u,i);if(e>-1)return new Kl(new Gl(o,l,t,u),null,e)}else if(a&Il.IncludeAnonymous||!l.type.isAnonymous||Zl(l)){let s;if(!(a&Il.IgnoreMounts)&&(s=Al.get(l))&&!s.overlay)return new e(s.tree,u,t,o);let c=new e(l,u,t,o);return a&Il.IncludeAnonymous||!c.type.isAnonymous?c:c.nextChild(n<0?l.children.length-1:0,n,r,i,a)}}}if(a&Il.IncludeAnonymous||!o.type.isAnonymous||(t=o.index>=0?o.index+n:n<0?-1:o._parent._tree.children.length,o=o._parent,!o))return null}}get firstChild(){return this.nextChild(0,1,0,4)}get lastChild(){return this.nextChild(this._tree.children.length-1,-1,0,4)}childAfter(e){return this.nextChild(0,1,e,2)}childBefore(e){return this.nextChild(this._tree.children.length-1,-1,e,-2)}prop(e){return this._tree.prop(e)}enter(t,n,r=0){let i;if(!(r&Il.IgnoreOverlays)&&(i=Al.get(this._tree))&&i.overlay){let a=t-this.from,o=r&Il.EnterBracketed&&i.bracketed;for(let{from:t,to:r}of i.overlay)if((n>0||o?t<=a:t<a)&&(n<0||o?r>=a:r>a))return new e(i.tree,i.overlay[0].from+this.from,-1,this)}return this.nextChild(0,1,t,n,r)}nextSignificantParent(){let e=this;for(;e.type.isAnonymous&&e._parent;)e=e._parent;return e}get parent(){return this._parent?this._parent.nextSignificantParent():null}get nextSibling(){return this._parent&&this.index>=0?this._parent.nextChild(this.index+1,1,0,4):null}get prevSibling(){return this._parent&&this.index>=0?this._parent.nextChild(this.index-1,-1,0,4):null}get tree(){return this._tree}toTree(){return this._tree}toString(){return this._tree.toString()}};function Ul(e,t,n,r){let i=e.cursor(),a=[];if(!i.firstChild())return a;if(n!=null){for(let e=!1;!e;)if(e=i.type.is(n),!i.nextSibling())return a}for(;;){if(r!=null&&i.type.is(r))return a;if(i.type.is(t)&&a.push(i.node),!i.nextSibling())return r==null?a:[]}}function Wl(e,t,n=t.length-1){for(let r=e;n>=0;r=r.parent){if(!r)return!1;if(!r.type.isAnonymous){if(t[n]&&t[n]!=r.name)return!1;n--}}return!0}var Gl=class{constructor(e,t,n,r){this.parent=e,this.buffer=t,this.index=n,this.start=r}},Kl=class e extends Vl{get name(){return this.type.name}get from(){return this.context.start+this.context.buffer.buffer[this.index+1]}get to(){return this.context.start+this.context.buffer.buffer[this.index+2]}constructor(e,t,n){super(),this.context=e,this._parent=t,this.index=n,this.type=e.buffer.set.types[e.buffer.buffer[n]]}child(t,n,r){let{buffer:i}=this.context,a=i.findChild(this.index+4,i.buffer[this.index+3],t,n-this.context.start,r);return a<0?null:new e(this.context,this,a)}get firstChild(){return this.child(1,0,4)}get lastChild(){return this.child(-1,0,4)}childAfter(e){return this.child(1,e,2)}childBefore(e){return this.child(-1,e,-2)}prop(e){return this.type.prop(e)}enter(t,n,r=0){if(r&Il.ExcludeBuffers)return null;let{buffer:i}=this.context,a=i.findChild(this.index+4,i.buffer[this.index+3],n>0?1:-1,t-this.context.start,n);return a<0?null:new e(this.context,this,a)}get parent(){return this._parent||this.context.parent.nextSignificantParent()}externalSibling(e){return this._parent?null:this.context.parent.nextChild(this.context.index+e,e,0,4)}get nextSibling(){let{buffer:t}=this.context,n=t.buffer[this.index+3];return n<(this._parent?t.buffer[this._parent.index+3]:t.buffer.length)?new e(this.context,this._parent,n):this.externalSibling(1)}get prevSibling(){let{buffer:t}=this.context,n=this._parent?this._parent.index+4:0;return this.index==n?this.externalSibling(-1):new e(this.context,this._parent,t.findChild(n,this.index,-1,0,4))}get tree(){return null}toTree(){let e=[],t=[],{buffer:n}=this.context,r=this.index+4,i=n.buffer[this.index+3];if(i>r){let a=n.buffer[this.index+1];e.push(n.slice(r,i,a)),t.push(0)}return new Y(this.type,e,t,this.to-this.from)}toString(){return this.context.buffer.childString(this.index)}};function ql(e){if(!e.length)return null;let t=0,n=e[0];for(let r=1;r<e.length;r++){let i=e[r];(i.from>n.from||i.to<n.to)&&(n=i,t=r)}let r=n instanceof Hl&&n.index<0?null:n.parent,i=e.slice();return r?i[t]=r:i.splice(t,1),new Jl(i,n)}var Jl=class{constructor(e,t){this.heads=e,this.node=t}get next(){return ql(this.heads)}};function Yl(e,t,n){let r=e.resolveInner(t,n),i=null;for(let e=r instanceof Hl?r:r.context.parent;e;e=e.parent)if(e.index<0){let a=e.parent;(i||=[r]).push(a.resolve(t,n)),e=a}else{let a=Al.get(e.tree);if(a&&a.overlay&&a.overlay[0].from<=t&&a.overlay[a.overlay.length-1].to>=t){let o=new Hl(a.tree,a.overlay[0].from+e.from,-1,e);(i||=[r]).push(Bl(o,t,n,!1))}}return i?ql(i):r}var Xl=class{get name(){return this.type.name}constructor(e,t=0){if(this.buffer=null,this.stack=[],this.index=0,this.bufferNode=null,this.mode=t&~Il.EnterBracketed,e instanceof Hl)this.yieldNode(e);else{this._tree=e.context.parent,this.buffer=e.context;for(let t=e._parent;t;t=t._parent)this.stack.unshift(t.index);this.bufferNode=e,this.yieldBuf(e.index)}}yieldNode(e){return e?(this._tree=e,this.type=e.type,this.from=e.from,this.to=e.to,!0):!1}yieldBuf(e,t){this.index=e;let{start:n,buffer:r}=this.buffer;return this.type=t||r.set.types[r.buffer[e]],this.from=n+r.buffer[e+1],this.to=n+r.buffer[e+2],!0}yield(e){return e?e instanceof Hl?(this.buffer=null,this.yieldNode(e)):(this.buffer=e.context,this.yieldBuf(e.index,e.type)):!1}toString(){return this.buffer?this.buffer.buffer.childString(this.index):this._tree.toString()}enterChild(e,t,n){if(!this.buffer)return this.yield(this._tree.nextChild(e<0?this._tree._tree.children.length-1:0,e,t,n,this.mode));let{buffer:r}=this.buffer,i=r.findChild(this.index+4,r.buffer[this.index+3],e,t-this.buffer.start,n);return i<0?!1:(this.stack.push(this.index),this.yieldBuf(i))}firstChild(){return this.enterChild(1,0,4)}lastChild(){return this.enterChild(-1,0,4)}childAfter(e){return this.enterChild(1,e,2)}childBefore(e){return this.enterChild(-1,e,-2)}enter(e,t,n=this.mode){return this.buffer?n&Il.ExcludeBuffers?!1:this.enterChild(1,e,t):this.yield(this._tree.enter(e,t,n))}parent(){if(!this.buffer)return this.yieldNode(this.mode&Il.IncludeAnonymous?this._tree._parent:this._tree.parent);if(this.stack.length)return this.yieldBuf(this.stack.pop());let e=this.mode&Il.IncludeAnonymous?this.buffer.parent:this.buffer.parent.nextSignificantParent();return this.buffer=null,this.yieldNode(e)}sibling(e){if(!this.buffer)return this._tree._parent?this.yield(this._tree.index<0?null:this._tree._parent.nextChild(this._tree.index+e,e,0,4,this.mode)):!1;let{buffer:t}=this.buffer,n=this.stack.length-1;if(e<0){let e=n<0?0:this.stack[n]+4;if(this.index!=e)return this.yieldBuf(t.findChild(e,this.index,-1,0,4))}else{let e=t.buffer[this.index+3];if(e<(n<0?t.buffer.length:t.buffer[this.stack[n]+3]))return this.yieldBuf(e)}return n<0&&this.yield(this.buffer.parent.nextChild(this.buffer.index+e,e,0,4,this.mode))}nextSibling(){return this.sibling(1)}prevSibling(){return this.sibling(-1)}atLastNode(e){let t,n,{buffer:r}=this;if(r){if(e>0){if(this.index<r.buffer.buffer.length)return!1}else for(let e=0;e<this.index;e++)if(r.buffer.buffer[e+3]<this.index)return!1;({index:t,parent:n}=r)}else({index:t,_parent:n}=this._tree);for(;n;{index:t,_parent:n}=n)if(t>-1)for(let r=t+e,i=e<0?-1:n._tree.children.length;r!=i;r+=e){let e=n._tree.children[r];if(this.mode&Il.IncludeAnonymous||e instanceof Rl||!e.type.isAnonymous||Zl(e))return!1}return!0}move(e,t){if(t&&this.enterChild(e,0,4))return!0;for(;;){if(this.sibling(e))return!0;if(this.atLastNode(e)||!this.parent())return!1}}next(e=!0){return this.move(1,e)}prev(e=!0){return this.move(-1,e)}moveTo(e,t=0){for(;(this.from==this.to||(t<1?this.from>=e:this.from>e)||(t>-1?this.to<=e:this.to<e))&&this.parent(););for(;this.enterChild(1,e,t););return this}get node(){if(!this.buffer)return this._tree;let e=this.bufferNode,t=null,n=0;if(e&&e.context==this.buffer)e:for(let r=this.index,i=this.stack.length;i>=0;){for(let a=e;a;a=a._parent)if(a.index==r){if(r==this.index)return a;t=a,n=i+1;break e}r=this.stack[--i]}for(let e=n;e<this.stack.length;e++)t=new Kl(this.buffer,t,this.stack[e]);return this.bufferNode=new Kl(this.buffer,t,this.index)}get tree(){return this.buffer?null:this._tree._tree}iterate(e,t){for(let n=0;;){let r=!1;if(this.type.isAnonymous||e(this)!==!1){if(this.firstChild()){n++;continue}this.type.isAnonymous||(r=!0)}for(;;){if(r&&t&&t(this),r=this.type.isAnonymous,!n)return;if(this.nextSibling())break;this.parent(),n--,r=!0}}}matchContext(e){if(!this.buffer)return Wl(this.node.parent,e);let{buffer:t}=this.buffer,{types:n}=t.set;for(let r=e.length-1,i=this.stack.length-1;r>=0;i--){if(i<0)return Wl(this._tree,e,r);let a=n[t.buffer[this.stack[i]]];if(!a.isAnonymous){if(e[r]&&e[r]!=a.name)return!1;r--}}return!0}};function Zl(e){return e.children.some(e=>e instanceof Rl||!e.type.isAnonymous||Zl(e))}function Ql(e){let{buffer:t,nodeSet:n,maxBufferLength:r=Dl,reused:i=[],minRepeatType:a=n.types.length}=e,o=Array.isArray(t)?new Ll(t,t.length):t,s=n.types,c=0,l=0;function u(e,t,_,v,y,b){let{id:x,start:S,end:C,size:w}=o,ee=l,T=c;if(w<0){if(o.next(),w==-1){let t=i[x];_.push(t),v.push(S-e);return}if(w==-3){c=x;return}if(w==-4){l=x;return}throw RangeError(`Unrecognized record size: ${w}`)}let E=s[x],D,O,te=S-e;if(C-S<=r&&(O=h(o.pos-t,y))){let t=new Uint16Array(O.size-O.skip),r=o.pos-O.size,i=t.length;for(;o.pos>r;)i=g(O.start,t,i);D=new Rl(t,C-O.start,n),te=O.start-e}else{let e=o.pos-w;o.next();let t=[],n=[],i=x>=a?x:-1,s=0,c=C;for(;o.pos>e;)i>=0&&o.id==i&&o.size>=0?(o.end<=c-r&&(p(t,n,S,s,o.end,c,i,ee,T),s=t.length,c=o.end),o.next()):b>2500?d(S,e,t,n):u(S,e,t,n,i,b+1);if(i>=0&&s>0&&s<t.length&&p(t,n,S,s,S,c,i,ee,T),t.reverse(),n.reverse(),i>-1&&s>0){let e=f(E,T);D=tu(E,t,n,0,t.length,0,C-S,e,e)}else D=m(E,t,n,C-S,ee-C,T)}_.push(D),v.push(te)}function d(e,t,i,a){let s=[],c=0,l=-1;for(;o.pos>t;){let{id:e,start:t,end:n,size:i}=o;if(i>4)o.next();else if(l>-1&&t<l)break;else l<0&&(l=n-r),s.push(e,t,n),c++,o.next()}if(c){let t=new Uint16Array(c*4),r=s[s.length-2];for(let e=s.length-3,n=0;e>=0;e-=3)t[n++]=s[e],t[n++]=s[e+1]-r,t[n++]=s[e+2]-r,t[n++]=n;i.push(new Rl(t,s[2]-r,n)),a.push(r-e)}}function f(e,t){return(n,r,i)=>{let a=0,o=n.length-1,s,c;if(o>=0&&(s=n[o])instanceof Y){if(!o&&s.type==e&&s.length==i)return s;(c=s.prop(J.lookAhead))&&(a=r[o]+s.length+c)}return m(e,n,r,i,a,t)}}function p(e,t,r,i,a,o,s,c,l){let u=[],d=[];for(;e.length>i;)u.push(e.pop()),d.push(t.pop()+r-a);e.push(m(n.types[s],u,d,o-a,c-o,l)),t.push(a-r)}function m(e,t,n,r,i,a,o){if(a){let e=[J.contextHash,a];o=o?[e].concat(o):[e]}if(i>25){let e=[J.lookAhead,i];o=o?[e].concat(o):[e]}return new Y(e,t,n,r,o)}function h(e,t){let n=o.fork(),i=0,s=0,c=0,l=n.end-r,u={size:0,start:0,skip:0};e:for(let r=n.pos-e;n.pos>r;){let e=n.size;if(n.id==t&&e>=0){u.size=i,u.start=s,u.skip=c,c+=4,i+=4,n.next();continue}let o=n.pos-e;if(e<0||o<r||n.start<l)break;let d=n.id>=a?4:0,f=n.start;for(n.next();n.pos>o;){if(n.size<0){if(n.size==-3||n.size==-4)d+=4;else break e}else n.id>=a&&(d+=4);n.next()}s=f,i+=e,c+=d}return(t<0||i==e)&&(u.size=i,u.start=s,u.skip=c),u.size>4?u:void 0}function g(e,t,n){let{id:r,start:i,end:s,size:u}=o;if(o.next(),u>=0&&r<a){let a=n;if(u>4){let r=o.pos-(u-4);for(;o.pos>r;)n=g(e,t,n)}t[--n]=a,t[--n]=s-e,t[--n]=i-e,t[--n]=r}else u==-3?c=r:u==-4&&(l=r);return n}let _=[],v=[];for(;o.pos>0;)u(e.start||0,e.bufferStart||0,_,v,-1,0);let y=e.length??(_.length?v[0]+_[0].length:0);return new Y(s[e.topID],_.reverse(),v.reverse(),y)}var $l=new WeakMap;function eu(e,t){if(!e.isAnonymous||t instanceof Rl||t.type!=e)return 1;let n=$l.get(t);if(n==null){n=1;for(let r of t.children){if(r.type!=e||!(r instanceof Y)){n=1;break}n+=eu(e,r)}$l.set(t,n)}return n}function tu(e,t,n,r,i,a,o,s,c){let l=0;for(let n=r;n<i;n++)l+=eu(e,t[n]);let u=Math.ceil(l*1.5/8),d=[],f=[];function p(t,n,r,i,o){for(let s=r;s<i;){let r=s,l=n[s],m=eu(e,t[s]);for(s++;s<i;s++){let n=eu(e,t[s]);if(m+n>=u)break;m+=n}if(s==r+1){if(m>u){let e=t[r];p(e.children,e.positions,0,e.children.length,n[r]+o);continue}d.push(t[r])}else{let i=n[s-1]+t[s-1].length-l;d.push(tu(e,t,n,r,s,l,i,null,c))}f.push(l+o-a)}}return p(t,n,r,i,0),(s||c)(d,f,o)}var nu=class e{constructor(e,t,n,r,i=!1,a=!1){this.from=e,this.to=t,this.tree=n,this.offset=r,this.open=!!i|(a?2:0)}get openStart(){return(this.open&1)>0}get openEnd(){return(this.open&2)>0}static addTree(t,n=[],r=!1){let i=[new e(0,t.length,t,0,!1,r)];for(let e of n)e.to>t.length&&i.push(e);return i}static applyChanges(t,n,r=128){if(!n.length)return t;let i=[],a=1,o=t.length?t[0]:null;for(let s=0,c=0,l=0;;s++){let u=s<n.length?n[s]:null,d=u?u.fromA:1e9;if(d-c>=r)for(;o&&o.from<d;){let n=o;if(c>=n.from||d<=n.to||l){let t=Math.max(n.from,c)-l,r=Math.min(n.to,d)-l;n=t>=r?null:new e(t,r,n.tree,n.offset+l,s>0,!!u)}if(n&&i.push(n),o.to>d)break;o=a<t.length?t[a++]:null}if(!u)break;c=u.toA,l=u.toA-u.toB}return i}},ru=class{startParse(e,t,n){return typeof e==`string`&&(e=new iu(e)),n=n?n.length?n.map(e=>new kl(e.from,e.to)):[new kl(0,0)]:[new kl(0,e.length)],this.createParse(e,t||[],n)}parse(e,t,n){let r=this.startParse(e,t,n);for(;;){let e=r.advance();if(e)return e}}},iu=class{constructor(e){this.string=e}get length(){return this.string.length}chunk(e){return this.string.slice(e)}get lineChunks(){return!1}read(e,t){return this.string.slice(e,t)}};new J({perNode:!0});var au=0,ou=class e{constructor(e,t,n,r){this.name=e,this.set=t,this.base=n,this.modified=r,this.id=au++}toString(){let{name:e}=this;for(let t of this.modified)t.name&&(e=`${t.name}(${e})`);return e}static define(t,n){let r=typeof t==`string`?t:`?`;if(t instanceof e&&(n=t),n?.base)throw Error(`Can not derive from a modified tag`);let i=new e(r,[],null,[]);if(i.set.push(i),n)for(let e of n.set)i.set.push(e);return i}static defineModifier(e){let t=new cu(e);return e=>e.modified.indexOf(t)>-1?e:cu.get(e.base||e,e.modified.concat(t).sort((e,t)=>e.id-t.id))}},su=0,cu=class e{constructor(e){this.name=e,this.instances=[],this.id=su++}static get(t,n){if(!n.length)return t;let r=n[0].instances.find(e=>e.base==t&&lu(n,e.modified));if(r)return r;let i=[],a=new ou(t.name,i,t,n);for(let e of n)e.instances.push(a);let o=uu(n);for(let n of t.set)if(!n.modified.length)for(let t of o)i.push(e.get(n,t));return a}};function lu(e,t){return e.length==t.length&&e.every((e,n)=>e==t[n])}function uu(e){let t=[[]];for(let n=0;n<e.length;n++)for(let r=0,i=t.length;r<i;r++)t.push(t[r].concat(e[n]));return t.sort((e,t)=>t.length-e.length)}function du(e){let t=Object.create(null);for(let n in e){let r=e[n];Array.isArray(r)||(r=[r]);for(let e of n.split(` `))if(e){let n=[],i=2,a=e;for(let t=0;;){if(a==`...`&&t>0&&t+3==e.length){i=1;break}let r=/^"(?:[^"\\]|\\.)*?"|[^\/!]+/.exec(a);if(!r)throw RangeError(`Invalid path: `+e);if(n.push(r[0]==`*`?``:r[0][0]==`"`?JSON.parse(r[0]):r[0]),t+=r[0].length,t==e.length)break;let o=e[t++];if(t==e.length&&o==`!`){i=0;break}if(o!=`/`)throw RangeError(`Invalid path: `+e);a=e.slice(t)}let o=n.length-1,s=n[o];if(!s)throw RangeError(`Invalid path: `+e);t[s]=new pu(r,i,o>0?n.slice(0,o):null).sort(t[s])}}return fu.add(t)}var fu=new J({combine(e,t){let n,r,i;for(;e||t;){if(!e||t&&e.depth<=t.depth?(i=t,t=t.next):(i=e,e=e.next),n&&n.mode==i.mode&&!i.context&&!n.context)continue;let a=new pu(i.tags,i.mode,i.context);n?n.next=a:r=a,n=a}return r}}),pu=class{constructor(e,t,n,r){this.tags=e,this.mode=t,this.context=n,this.next=r}get opaque(){return this.mode==0}get inherit(){return this.mode==1}sort(e){return!e||e.depth<this.depth?(this.next=e,this):(e.next=this.sort(e.next),e)}get depth(){return this.context?this.context.length:0}};pu.empty=new pu([],2,null);function mu(e,t){let n=Object.create(null);for(let t of e)if(!Array.isArray(t.tag))n[t.tag.id]=t.class;else for(let e of t.tag)n[e.id]=t.class;let{scope:r,all:i=null}=t||{};return{style:e=>{let t=i;for(let r of e)for(let e of r.set){let r=n[e.id];if(r){t=t?t+` `+r:r;break}}return t},scope:r}}function hu(e,t){let n=null;for(let r of e){let e=r.style(t);e&&(n=n?n+` `+e:e)}return n}function gu(e,t,n,r=0,i=e.length){let a=new _u(r,Array.isArray(t)?t:[t],n);a.highlightRange(e.cursor(),r,i,``,a.highlighters),a.flush(i)}var _u=class{constructor(e,t,n){this.at=e,this.highlighters=t,this.span=n,this.class=``}startSpan(e,t){t!=this.class&&(this.flush(e),e>this.at&&(this.at=e),this.class=t)}flush(e){e>this.at&&this.class&&this.span(this.at,e,this.class)}highlightRange(e,t,n,r,i){let{type:a,from:o,to:s}=e;if(o>=n||s<=t)return;a.isTop&&(i=this.highlighters.filter(e=>!e.scope||e.scope(a)));let c=r,l=vu(e)||pu.empty,u=hu(i,l.tags);if(u&&(c&&(c+=` `),c+=u,l.mode==1&&(r+=(r?` `:``)+u)),this.startSpan(Math.max(t,o),c),l.opaque)return;let d=e.tree&&e.tree.prop(J.mounted);if(d&&d.overlay){let a=e.node.enter(d.overlay[0].from+o,1),l=this.highlighters.filter(e=>!e.scope||e.scope(d.tree.type)),u=e.firstChild();for(let f=0,p=o;;f++){let m=f<d.overlay.length?d.overlay[f]:null,h=m?m.from+o:s,g=Math.max(t,p),_=Math.min(n,h);if(g<_&&u)for(;e.from<_&&(this.highlightRange(e,g,_,r,i),this.startSpan(Math.min(_,e.to),c),!(e.to>=h||!e.nextSibling())););if(!m||h>n)break;p=m.to+o,p>t&&(this.highlightRange(a.cursor(),Math.max(t,m.from+o),Math.min(n,p),``,l),this.startSpan(Math.min(n,p),c))}u&&e.parent()}else if(e.firstChild()){d&&(r=``);do if(!(e.to<=t)){if(e.from>=n)break;this.highlightRange(e,t,n,r,i),this.startSpan(Math.min(n,e.to),c)}while(e.nextSibling());e.parent()}}};function vu(e){let t=e.type.prop(fu);for(;t&&t.context&&!e.matchContext(t.context);)t=t.next;return t||null}var X=ou.define,yu=X(),bu=X(),xu=X(bu),Su=X(bu),Cu=X(),wu=X(Cu),Tu=X(Cu),Eu=X(),Du=X(Eu),Ou=X(),ku=X(),Au=X(),ju=X(Au),Mu=X(),Z={comment:yu,lineComment:X(yu),blockComment:X(yu),docComment:X(yu),name:bu,variableName:X(bu),typeName:xu,tagName:X(xu),propertyName:Su,attributeName:X(Su),className:X(bu),labelName:X(bu),namespace:X(bu),macroName:X(bu),literal:Cu,string:wu,docString:X(wu),character:X(wu),attributeValue:X(wu),number:Tu,integer:X(Tu),float:X(Tu),bool:X(Cu),regexp:X(Cu),escape:X(Cu),color:X(Cu),url:X(Cu),keyword:Ou,self:X(Ou),null:X(Ou),atom:X(Ou),unit:X(Ou),modifier:X(Ou),operatorKeyword:X(Ou),controlKeyword:X(Ou),definitionKeyword:X(Ou),moduleKeyword:X(Ou),operator:ku,derefOperator:X(ku),arithmeticOperator:X(ku),logicOperator:X(ku),bitwiseOperator:X(ku),compareOperator:X(ku),updateOperator:X(ku),definitionOperator:X(ku),typeOperator:X(ku),controlOperator:X(ku),punctuation:Au,separator:X(Au),bracket:ju,angleBracket:X(ju),squareBracket:X(ju),paren:X(ju),brace:X(ju),content:Eu,heading:Du,heading1:X(Du),heading2:X(Du),heading3:X(Du),heading4:X(Du),heading5:X(Du),heading6:X(Du),contentSeparator:X(Eu),list:X(Eu),quote:X(Eu),emphasis:X(Eu),strong:X(Eu),link:X(Eu),monospace:X(Eu),strikethrough:X(Eu),inserted:X(),deleted:X(),changed:X(),invalid:X(),meta:Mu,documentMeta:X(Mu),annotation:X(Mu),processingInstruction:X(Mu),definition:ou.defineModifier(`definition`),constant:ou.defineModifier(`constant`),function:ou.defineModifier(`function`),standard:ou.defineModifier(`standard`),local:ou.defineModifier(`local`),special:ou.defineModifier(`special`)};for(let e in Z){let t=Z[e];t instanceof ou&&(t.name=e)}mu([{tag:Z.link,class:`tok-link`},{tag:Z.heading,class:`tok-heading`},{tag:Z.emphasis,class:`tok-emphasis`},{tag:Z.strong,class:`tok-strong`},{tag:Z.keyword,class:`tok-keyword`},{tag:Z.atom,class:`tok-atom`},{tag:Z.bool,class:`tok-bool`},{tag:Z.url,class:`tok-url`},{tag:Z.labelName,class:`tok-labelName`},{tag:Z.inserted,class:`tok-inserted`},{tag:Z.deleted,class:`tok-deleted`},{tag:Z.literal,class:`tok-literal`},{tag:Z.string,class:`tok-string`},{tag:Z.number,class:`tok-number`},{tag:[Z.regexp,Z.escape,Z.special(Z.string)],class:`tok-string2`},{tag:Z.variableName,class:`tok-variableName`},{tag:Z.local(Z.variableName),class:`tok-variableName tok-local`},{tag:Z.definition(Z.variableName),class:`tok-variableName tok-definition`},{tag:Z.special(Z.variableName),class:`tok-variableName2`},{tag:Z.definition(Z.propertyName),class:`tok-propertyName tok-definition`},{tag:Z.typeName,class:`tok-typeName`},{tag:Z.namespace,class:`tok-namespace`},{tag:Z.className,class:`tok-className`},{tag:Z.macroName,class:`tok-macroName`},{tag:Z.propertyName,class:`tok-propertyName`},{tag:Z.operator,class:`tok-operator`},{tag:Z.comment,class:`tok-comment`},{tag:Z.meta,class:`tok-meta`},{tag:Z.invalid,class:`tok-invalid`},{tag:Z.punctuation,class:`tok-punctuation`}]);function Nu(e,t,n,r=0,i=0){t??(t=e.search(/[^\s\u00a0]/),t==-1&&(t=e.length));let a=i;for(let i=r;i<t;i++)e.charCodeAt(i)==9?a+=n-a%n:a++;return a}var Pu=class{constructor(e,t,n,r){this.string=e,this.tabSize=t,this.indentUnit=n,this.overrideIndent=r,this.pos=0,this.start=0,this.lastColumnPos=0,this.lastColumnValue=0}eol(){return this.pos>=this.string.length}sol(){return this.pos==0}peek(){return this.string.charAt(this.pos)||void 0}next(){if(this.pos<this.string.length)return this.string.charAt(this.pos++)}eat(e){let t=this.string.charAt(this.pos),n;if(n=typeof e==`string`?t==e:t&&(e instanceof RegExp?e.test(t):e(t)),n)return++this.pos,t}eatWhile(e){let t=this.pos;for(;this.eat(e););return this.pos>t}eatSpace(){let e=this.pos;for(;/[\s\u00a0]/.test(this.string.charAt(this.pos));)++this.pos;return this.pos>e}skipToEnd(){this.pos=this.string.length}skipTo(e){let t=this.string.indexOf(e,this.pos);if(t>-1)return this.pos=t,!0}backUp(e){this.pos-=e}column(){return this.lastColumnPos<this.start&&(this.lastColumnValue=Nu(this.string,this.start,this.tabSize,this.lastColumnPos,this.lastColumnValue),this.lastColumnPos=this.start),this.lastColumnValue}indentation(){return this.overrideIndent??Nu(this.string,null,this.tabSize)}match(e,t,n){if(typeof e==`string`){let r=e=>n?e.toLowerCase():e;return r(this.string.substr(this.pos,e.length))==r(e)?(t!==!1&&(this.pos+=e.length),!0):null}{let n=this.string.slice(this.pos).match(e);return n&&n.index>0?null:(n&&t!==!1&&(this.pos+=n[0].length),n)}}current(){return this.string.slice(this.start,this.pos)}},Fu=new J;function Iu(e){return F.define({combine:e?t=>t.concat(e):void 0})}var Lu=new J,Ru=class{constructor(e,t,n=[],r=``){this.data=e,this.name=r,R.prototype.hasOwnProperty(`tree`)||Object.defineProperty(R.prototype,"tree",{get(){return Bu(this)}}),this.parser=t,this.extension=[Yu.of(this),R.languageData.of((e,t,n)=>{let r=zu(e,t,n),i=r.type.prop(Fu);if(!i)return[];let a=e.facet(i),o=r.type.prop(Lu);if(o){let i=r.resolve(t-r.from,n);for(let t of o)if(t.test(i,e)){let n=e.facet(t.facet);return t.type==`replace`?n:n.concat(a)}}return a})].concat(n)}isActiveAt(e,t,n=-1){return zu(e,t,n).type.prop(Fu)==this.data}findRegions(e){let t=e.facet(Yu);if(t?.data==this.data)return[{from:0,to:e.doc.length}];if(!t||!t.allowsNesting)return[];let n=[],r=(e,t)=>{if(e.prop(Fu)==this.data){n.push({from:t,to:t+e.length});return}let i=e.prop(J.mounted);if(i){if(i.tree.prop(Fu)==this.data){if(i.overlay)for(let e of i.overlay)n.push({from:e.from+t,to:e.to+t});else n.push({from:t,to:t+e.length});return}if(i.overlay){let e=n.length;if(r(i.tree,i.overlay[0].from+t),n.length>e)return}}for(let n=0;n<e.children.length;n++){let i=e.children[n];i instanceof Y&&r(i,e.positions[n]+t)}};return r(Bu(e),0),n}get allowsNesting(){return!0}};Ru.setState=I.define();function zu(e,t,n){let r=e.facet(Yu),i=Bu(e).topNode;if(!r||r.allowsNesting)for(let e=i;e;e=e.enter(t,n,Il.ExcludeBuffers|Il.EnterBracketed))e.type.isTop&&(i=e);return i}function Bu(e){let t=e.field(Ru.state,!1);return t?t.tree:Y.empty}var Vu=class{constructor(e){this.doc=e,this.cursorPos=0,this.string=``,this.cursor=e.iter()}get length(){return this.doc.length}syncTo(e){return this.string=this.cursor.next(e-this.cursorPos).value,this.cursorPos=e+this.string.length,this.cursorPos-this.string.length}chunk(e){return this.syncTo(e),this.string}get lineChunks(){return!0}read(e,t){let n=this.cursorPos-this.string.length;return e<n||t>=this.cursorPos?this.doc.sliceString(e,t):this.string.slice(e-n,t-n)}},Hu=null,Uu=class e{constructor(e,t,n=[],r,i,a,o,s){this.parser=e,this.state=t,this.fragments=n,this.tree=r,this.treeLen=i,this.viewport=a,this.skipped=o,this.scheduleOn=s,this.parse=null,this.tempSkipped=[]}static create(t,n,r){return new e(t,n,[],Y.empty,0,r,[],null)}startParse(){return this.parser.startParse(new Vu(this.state.doc),this.fragments)}work(e,t){return t!=null&&t>=this.state.doc.length&&(t=void 0),this.tree!=Y.empty&&this.isDone(t??this.state.doc.length)?(this.takeTree(),!0):this.withContext(()=>{if(typeof e==`number`){let t=Date.now()+e;e=()=>Date.now()>t}for(this.parse||=this.startParse(),t!=null&&(this.parse.stoppedAt==null||this.parse.stoppedAt>t)&&t<this.state.doc.length&&this.parse.stopAt(t);;){let n=this.parse.advance();if(n){if(this.fragments=this.withoutTempSkipped(nu.addTree(n,this.fragments,this.parse.stoppedAt!=null)),this.treeLen=this.parse.stoppedAt??this.state.doc.length,this.tree=n,this.parse=null,this.treeLen<(t??this.state.doc.length))this.parse=this.startParse();else return!0}if(e())return!1}})}takeTree(){let e,t;this.parse&&(e=this.parse.parsedPos)>=this.treeLen&&((this.parse.stoppedAt==null||this.parse.stoppedAt>e)&&this.parse.stopAt(e),this.withContext(()=>{for(;!(t=this.parse.advance()););}),this.treeLen=e,this.tree=t,this.fragments=this.withoutTempSkipped(nu.addTree(this.tree,this.fragments,!0)),this.parse=null)}withContext(e){let t=Hu;Hu=this;try{return e()}finally{Hu=t}}withoutTempSkipped(e){for(let t;t=this.tempSkipped.pop();)e=Wu(e,t.from,t.to);return e}changes(t,n){let{fragments:r,tree:i,treeLen:a,viewport:o,skipped:s}=this;if(this.takeTree(),!t.empty){let e=[];if(t.iterChangedRanges((t,n,r,i)=>e.push({fromA:t,toA:n,fromB:r,toB:i})),r=nu.applyChanges(r,e),i=Y.empty,a=0,o={from:t.mapPos(o.from,-1),to:t.mapPos(o.to,1)},this.skipped.length){s=[];for(let e of this.skipped){let n=t.mapPos(e.from,1),r=t.mapPos(e.to,-1);n<r&&s.push({from:n,to:r})}}}return new e(this.parser,n,r,i,a,o,s,this.scheduleOn)}updateViewport(e){if(this.viewport.from==e.from&&this.viewport.to==e.to)return!1;this.viewport=e;let t=this.skipped.length;for(let t=0;t<this.skipped.length;t++){let{from:n,to:r}=this.skipped[t];n<e.to&&r>e.from&&(this.fragments=Wu(this.fragments,n,r),this.skipped.splice(t--,1))}return this.skipped.length>=t?!1:(this.reset(),!0)}reset(){this.parse&&=(this.takeTree(),null)}skipUntilInView(e,t){this.skipped.push({from:e,to:t})}static getSkippingParser(e){return new class extends ru{createParse(t,n,r){let i=r[0].from,a=r[r.length-1].to;return{parsedPos:i,advance(){let t=Hu;if(t){for(let e of r)t.tempSkipped.push(e);e&&(t.scheduleOn=t.scheduleOn?Promise.all([t.scheduleOn,e]):e)}return this.parsedPos=a,new Y(Ml.none,[],[],a-i)},stoppedAt:null,stopAt(){}}}}}isDone(e){e=Math.min(e,this.state.doc.length);let t=this.fragments;return this.treeLen>=e&&t.length&&t[0].from==0&&t[0].to>=e}static get(){return Hu}};function Wu(e,t,n){return nu.applyChanges(e,[{fromA:t,toA:n,fromB:t,toB:n}])}var Gu=class e{constructor(e){this.context=e,this.tree=e.tree}apply(t){if(!t.docChanged&&this.tree==this.context.tree)return this;let n=this.context.changes(t.changes,t.state),r=this.context.treeLen==t.startState.doc.length?void 0:Math.max(t.changes.mapPos(this.context.treeLen),n.viewport.to);return n.work(20,r)||n.takeTree(),new e(n)}static init(t){let n=Math.min(3e3,t.doc.length),r=Uu.create(t.facet(Yu).parser,t,{from:0,to:n});return r.work(20,n)||r.takeTree(),new e(r)}};Ru.state=Ge.define({create:Gu.init,update(e,t){for(let e of t.effects)if(e.is(Ru.setState))return e.value;return t.startState.facet(Yu)==t.state.facet(Yu)?e.apply(t):Gu.init(t.state)}});var Ku=e=>{let t=setTimeout(()=>e(),500);return()=>clearTimeout(t)};typeof requestIdleCallback<`u`&&(Ku=e=>{let t=-1,n=setTimeout(()=>{t=requestIdleCallback(e,{timeout:400})},100);return()=>t<0?clearTimeout(n):cancelIdleCallback(t)});var qu=typeof navigator<`u`&&navigator.scheduling?.isInputPending?()=>navigator.scheduling.isInputPending():null,Ju=Zr.fromClass(class{constructor(e){this.view=e,this.working=null,this.workScheduled=0,this.chunkEnd=-1,this.chunkBudget=-1,this.work=this.work.bind(this),this.scheduleWork()}update(e){let t=this.view.state.field(Ru.state).context;(t.updateViewport(e.view.viewport)||this.view.viewport.to>t.treeLen)&&this.scheduleWork(),(e.docChanged||e.selectionSet)&&(this.view.hasFocus&&(this.chunkBudget+=50),this.scheduleWork()),this.checkAsyncSchedule(t)}scheduleWork(){if(this.working)return;let{state:e}=this.view,t=e.field(Ru.state);t.tree==t.context.tree&&t.context.isDone(e.doc.length)||(this.working=Ku(this.work))}work(e){this.working=null;let t=Date.now();if(this.chunkEnd<t&&(this.chunkEnd<0||this.view.hasFocus)&&(this.chunkEnd=t+3e4,this.chunkBudget=3e3),this.chunkBudget<=0)return;let{state:n,viewport:{to:r}}=this.view,i=n.field(Ru.state);if(i.tree==i.context.tree&&i.context.isDone(r+1e5))return;let a=Date.now()+Math.min(this.chunkBudget,100,e&&!qu?Math.max(25,e.timeRemaining()-5):1e9),o=i.context.treeLen<r&&n.doc.length>r+1e3,s=i.context.work(()=>qu&&qu()||Date.now()>a,r+(o?0:1e5));this.chunkBudget-=Date.now()-t,(s||this.chunkBudget<=0)&&(i.context.takeTree(),this.view.dispatch({effects:Ru.setState.of(new Gu(i.context))})),this.chunkBudget>0&&(!s||o)&&this.scheduleWork(),this.checkAsyncSchedule(i.context)}checkAsyncSchedule(e){e.scheduleOn&&=(this.workScheduled++,e.scheduleOn.then(()=>this.scheduleWork()).catch(e=>qr(this.view.state,e)).then(()=>this.workScheduled--),null)}destroy(){this.working&&this.working()}isWorking(){return!!(this.working||this.workScheduled>0)}},{eventHandlers:{focus(){this.scheduleWork()}}}),Yu=F.define({combine(e){return e.length?e[0]:null},enables:e=>[Ru.state,Ju,q.contentAttributes.compute([e],t=>{let n=t.facet(e);return n&&n.name?{"data-language":n.name}:{}})]}),Xu=F.define(),Zu=F.define({combine:e=>{if(!e.length)return`  `;let t=e[0];if(!t||/\S/.test(t)||Array.from(t).some(e=>e!=t[0]))throw Error(`Invalid indent unit: `+JSON.stringify(e[0]));return t}});function Qu(e){let t=e.facet(Zu);return t.charCodeAt(0)==9?e.tabSize*t.length:t.length}function $u(e,t){let n=``,r=e.tabSize,i=e.facet(Zu)[0];if(i==`	`){for(;t>=r;)n+=`	`,t-=r;i=` `}for(let e=0;e<t;e++)n+=i;return n}function ed(e,t){e instanceof R&&(e=new td(e));for(let n of e.state.facet(Xu)){let r=n(e,t);if(r!==void 0)return r}let n=Bu(e.state);return n.length>=t?rd(e,n,t):null}var td=class{constructor(e,t={}){this.state=e,this.options=t,this.unit=Qu(e)}lineAt(e,t=1){let n=this.state.doc.lineAt(e),{simulateBreak:r,simulateDoubleBreak:i}=this.options;return r!=null&&r>=n.from&&r<=n.to?i&&r==e?{text:``,from:e}:(t<0?r<e:r<=e)?{text:n.text.slice(r-n.from),from:r}:{text:n.text.slice(0,r-n.from),from:n.from}:n}textAfterPos(e,t=1){if(this.options.simulateDoubleBreak&&e==this.options.simulateBreak)return``;let{text:n,from:r}=this.lineAt(e,t);return n.slice(e-r,Math.min(n.length,e+100-r))}column(e,t=1){let{text:n,from:r}=this.lineAt(e,t),i=this.countColumn(n,e-r),a=this.options.overrideIndentation?this.options.overrideIndentation(r):-1;return a>-1&&(i+=a-this.countColumn(n,n.search(/\S|$/))),i}countColumn(e,t=e.length){return Wt(e,this.state.tabSize,t)}lineIndent(e,t=1){let{text:n,from:r}=this.lineAt(e,t),i=this.options.overrideIndentation;if(i){let e=i(r);if(e>-1)return e}return this.countColumn(n,n.search(/\S|$/))}get simulatedBreak(){return this.options.simulateBreak||null}},nd=new J;function rd(e,t,n){let r=t.resolveStack(n),i=t.resolveInner(n,-1).resolve(n,0).enterUnfinishedNodesBefore(n);if(i!=r.node){let e=[];for(let t=i;t&&!(t.from<r.node.from||t.to>r.node.to||t.from==r.node.from&&t.type==r.node.type);t=t.parent)e.push(t);for(let t=e.length-1;t>=0;t--)r={node:e[t],next:r}}return id(r,e,n)}function id(e,t,n){for(let r=e;r;r=r.next){let e=od(r.node);if(e)return e(cd.create(t,n,r))}return 0}function ad(e){return e.pos==e.options.simulateBreak&&e.options.simulateDoubleBreak}function od(e){let t=e.type.prop(nd);if(t)return t;let n=e.firstChild,r;if(n&&(r=n.type.prop(J.closedBy))){let t=e.lastChild,n=t&&r.indexOf(t.name)>-1;return e=>dd(e,!0,1,void 0,n&&!ad(e)?t.from:void 0)}return e.parent==null?sd:null}function sd(){return 0}var cd=class e extends td{constructor(e,t,n){super(e.state,e.options),this.base=e,this.pos=t,this.context=n}get node(){return this.context.node}static create(t,n,r){return new e(t,n,r)}get textAfter(){return this.textAfterPos(this.pos)}get baseIndent(){return this.baseIndentFor(this.node)}baseIndentFor(e){let t=this.state.doc.lineAt(e.from);for(;;){let n=e.resolve(t.from);for(;n.parent&&n.parent.from==n.from;)n=n.parent;if(ld(n,e))break;t=this.state.doc.lineAt(n.from)}return this.lineIndent(t.from)}continue(){return id(this.context.next,this.base,this.pos)}};function ld(e,t){for(let n=t;n;n=n.parent)if(e==n)return!0;return!1}function ud(e){let t=e.node,n=t.childAfter(t.from),r=t.lastChild;if(!n)return null;let i=e.options.simulateBreak,a=e.state.doc.lineAt(n.from),o=i==null||i<=a.from?a.to:Math.min(a.to,i);for(let e=n.to;;){let i=t.childAfter(e);if(!i||i==r)return null;if(!i.type.isSkipped){if(i.from>=o)return null;let e=/^ */.exec(a.text.slice(n.to-a.from))[0].length;return{from:n.from,to:n.to+e}}e=i.to}}function dd(e,t,n,r,i){let a=e.textAfter,o=a.match(/^\s*/)[0].length,s=r&&a.slice(o,o+r.length)==r||i==e.pos+o,c=t?ud(e):null;return c?s?e.column(c.from):e.column(c.to):e.baseIndent+(s?0:e.unit*n)}var fd=200;function pd(){return R.transactionFilter.of(e=>{if(!e.docChanged||!e.isUserEvent(`input.type`)&&!e.isUserEvent(`input.complete`))return e;let t=e.startState.languageDataAt(`indentOnInput`,e.startState.selection.main.head);if(!t.length)return e;let n=e.newDoc,{head:r}=e.newSelection.main,i=n.lineAt(r);if(r>i.from+fd)return e;let a=n.sliceString(i.from,r);if(!t.some(e=>e.test(a)))return e;let{state:o}=e,s=-1,c=[];for(let{head:e}of o.selection.ranges){let t=o.doc.lineAt(e);if(t.from==s)continue;s=t.from;let n=ed(o,t.from);if(n==null)continue;let r=/^\s*/.exec(t.text)[0],i=$u(o,n);r!=i&&c.push({from:t.from,to:t.from+r.length,insert:i})}return c.length?[e,{changes:c,sequential:!0}]:e})}var md=F.define(),hd=new J;function gd(e,t,n){let r=Bu(e);if(r.length<n)return null;let i=r.resolveStack(n,1),a=null;for(let o=i;o;o=o.next){let i=o.node;if(i.to<=n||i.from>n)continue;if(a&&i.from<t)break;let s=i.type.prop(hd);if(s&&(i.to<r.length-50||r.length==e.doc.length||!_d(i))){let r=s(i,e);r&&r.from<=n&&r.from>=t&&r.to>n&&(a=r)}}return a}function _d(e){let t=e.lastChild;return t&&t.to==e.to&&t.type.isError}function vd(e,t,n){for(let r of e.facet(md)){let i=r(e,t,n);if(i)return i}return gd(e,t,n)}function yd(e,t){let n=t.mapPos(e.from,1),r=t.mapPos(e.to,-1);return n>=r?void 0:{from:n,to:r}}var bd=I.define({map:yd}),xd=I.define({map:yd});function Sd(e){let t=[];for(let{head:n}of e.state.selection.ranges)t.some(e=>e.from<=n&&e.to>=n)||t.push(e.lineBlockAt(n));return t}var Cd=Ge.define({create(){return H.none},update(e,t){t.isUserEvent(`delete`)&&t.changes.iterChangedRanges((t,n)=>e=wd(e,t,n)),e=e.map(t.changes);let n=[];for(let r of t.effects)r.is(bd)&&!Ed(e,r.value.from,r.value.to)?n.push(r.value):r.is(xd)&&(e=e.update({filter:(e,t)=>r.value.from!=e||r.value.to!=t,filterFrom:r.value.from,filterTo:r.value.to}));if(n.length){let{preparePlaceholder:r}=t.state.facet(Nd),i=n.map(e=>(r?H.replace({widget:new Ld(r(t.state,e))}):Id).range(e.from,e.to));e=e.update({add:i})}return t.selection&&(e=wd(e,t.selection.main.head)),e},provide:e=>q.decorations.from(e),toJSON(e,t){let n=[];return e.between(0,t.doc.length,(e,t)=>{n.push(e,t)}),n},fromJSON(e){if(!Array.isArray(e)||e.length%2)throw RangeError(`Invalid JSON for fold state`);let t=[];for(let n=0;n<e.length;){let r=e[n++],i=e[n++];if(typeof r!=`number`||typeof i!=`number`)throw RangeError(`Invalid JSON for fold state`);t.push(Id.range(r,i))}return H.set(t,!0)}});function wd(e,t,n=t){let r=!1;return e.between(t,n,(e,i)=>{e<n&&i>t&&(r=!0)}),r?e.update({filterFrom:t,filterTo:n,filter:(e,r)=>e>=n||r<=t}):e}function Td(e,t,n){var r;let i=null;return(r=e.field(Cd,!1))==null||r.between(t,n,(e,t)=>{(!i||i.from>e)&&(i={from:e,to:t})}),i}function Ed(e,t,n){let r=!1;return e.between(t,t,(e,i)=>{e==t&&i==n&&(r=!0)}),r}function Dd(e,t){return e.field(Cd,!1)?t:t.concat(I.appendConfig.of(Pd()))}var Od=e=>{for(let t of Sd(e)){let n=vd(e.state,t.from,t.to);if(n)return e.dispatch({effects:Dd(e.state,[bd.of(n),Ad(e,n)])}),!0}return!1},kd=e=>{if(!e.state.field(Cd,!1))return!1;let t=[];for(let n of Sd(e)){let r=Td(e.state,n.from,n.to);r&&t.push(xd.of(r),Ad(e,r,!1))}return t.length&&e.dispatch({effects:t}),t.length>0};function Ad(e,t,n=!0){let r=e.state.doc.lineAt(t.from).number,i=e.state.doc.lineAt(t.to).number;return q.announce.of(`${e.state.phrase(n?`Folded lines`:`Unfolded lines`)} ${r} ${e.state.phrase(`to`)} ${i}.`)}var jd=[{key:`Ctrl-Shift-[`,mac:`Cmd-Alt-[`,run:Od},{key:`Ctrl-Shift-]`,mac:`Cmd-Alt-]`,run:kd},{key:`Ctrl-Alt-[`,run:e=>{let{state:t}=e,n=[];for(let r=0;r<t.doc.length;){let i=e.lineBlockAt(r),a=vd(t,i.from,i.to);a&&n.push(bd.of(a)),r=(a?e.lineBlockAt(a.to):i).to+1}return n.length&&e.dispatch({effects:Dd(e.state,n)}),!!n.length}},{key:`Ctrl-Alt-]`,run:e=>{let t=e.state.field(Cd,!1);if(!t||!t.size)return!1;let n=[];return t.between(0,e.state.doc.length,(e,t)=>{n.push(xd.of({from:e,to:t}))}),e.dispatch({effects:n}),!0}}],Md={placeholderDOM:null,preparePlaceholder:null,placeholderText:`…`},Nd=F.define({combine(e){return Tt(e,Md)}});function Pd(e){let t=[Cd,Vd];return e&&t.push(Nd.of(e)),t}function Fd(e,t){let{state:n}=e,r=n.facet(Nd),i=t=>{let n=e.lineBlockAt(e.posAtDOM(t.target)),r=Td(e.state,n.from,n.to);r&&e.dispatch({effects:xd.of(r)}),t.preventDefault()};if(r.placeholderDOM)return r.placeholderDOM(e,i,t);let a=document.createElement(`span`);return a.textContent=r.placeholderText,a.setAttribute(`aria-label`,n.phrase(`folded code`)),a.title=n.phrase(`unfold`),a.className=`cm-foldPlaceholder`,a.onclick=i,a}var Id=H.replace({widget:new class extends Tn{toDOM(e){return Fd(e,null)}}}),Ld=class extends Tn{constructor(e){super(),this.value=e}eq(e){return this.value==e.value}toDOM(e){return Fd(e,this.value)}},Rd={openText:`⌄`,closedText:`›`,markerDOM:null,domEventHandlers:{},foldingChanged:()=>!1},zd=class extends tl{constructor(e,t){super(),this.config=e,this.open=t}eq(e){return this.config==e.config&&this.open==e.open}toDOM(e){if(this.config.markerDOM)return this.config.markerDOM(this.open);let t=document.createElement(`span`);return t.textContent=this.open?this.config.openText:this.config.closedText,t.title=e.state.phrase(this.open?`Fold line`:`Unfold line`),t}};function Bd(e={}){let t={...Rd,...e},n=new zd(t,!0),r=new zd(t,!1),i=Zr.fromClass(class{constructor(e){this.from=e.viewport.from,this.markers=this.buildMarkers(e)}update(e){(e.docChanged||e.viewportChanged||e.startState.facet(Yu)!=e.state.facet(Yu)||e.startState.field(Cd,!1)!=e.state.field(Cd,!1)||Bu(e.startState)!=Bu(e.state)||t.foldingChanged(e))&&(this.markers=this.buildMarkers(e.view))}buildMarkers(e){let t=new Nt;for(let i of e.viewportLineBlocks){let a=Td(e.state,i.from,i.to)?r:vd(e.state,i.from,i.to)?n:null;a&&t.add(i.from,i.from,a)}return t.finish()}}),{domEventHandlers:a}=t;return[i,ol({class:`cm-foldGutter`,markers(e){return e.plugin(i)?.markers||z.empty},initialSpacer(){return new zd(t,!1)},domEventHandlers:{...a,click:(e,t,n)=>{if(a.click&&a.click(e,t,n))return!0;let r=Td(e.state,t.from,t.to);if(r)return e.dispatch({effects:xd.of(r)}),!0;let i=vd(e.state,t.from,t.to);return i?(e.dispatch({effects:bd.of(i)}),!0):!1}}}),Pd()]}var Vd=q.baseTheme({".cm-foldPlaceholder":{backgroundColor:`#eee`,border:`1px solid #ddd`,color:`#888`,borderRadius:`.2em`,margin:`0 1px`,padding:`0 1px`,cursor:`pointer`},".cm-foldGutter span":{padding:`0 1px`,cursor:`pointer`}}),Hd=class e{constructor(e,t){this.specs=e;let n;function r(e){let t=Xt.newName();return(n||=Object.create(null))[`.`+t]=e,t}let i=typeof t.all==`string`?t.all:t.all?r(t.all):void 0,a=t.scope;this.scope=a instanceof Ru?e=>e.prop(Fu)==a.data:a?e=>e==a:void 0,this.style=mu(e.map(e=>({tag:e.tag,class:e.class||r(Object.assign({},e,{tag:null}))})),{all:i}).style,this.module=n?new Xt(n):null,this.themeType=t.themeType}static define(t,n){return new e(t,n||{})}},Ud=F.define(),Wd=F.define({combine(e){return e.length?[e[0]]:null}});function Gd(e){let t=e.facet(Ud);return t.length?t:e.facet(Wd)}function Kd(e,t){let n=[Jd],r;return e instanceof Hd&&(e.module&&n.push(q.styleModule.of(e.module)),r=e.themeType),t?.fallback?n.push(Wd.of(e)):r?n.push(Ud.computeN([q.darkTheme],t=>t.facet(q.darkTheme)==(r==`dark`)?[e]:[])):n.push(Ud.of(e)),n}var qd=class{constructor(e){this.markCache=Object.create(null),this.tree=Bu(e.state),this.decorations=this.buildDeco(e,Gd(e.state)),this.decoratedTo=e.viewport.to}update(e){let t=Bu(e.state),n=Gd(e.state),r=n!=Gd(e.startState),{viewport:i}=e.view,a=e.changes.mapPos(this.decoratedTo,1);t.length<i.to&&!r&&t.type==this.tree.type&&a>=i.to?(this.decorations=this.decorations.map(e.changes),this.decoratedTo=a):(t!=this.tree||e.viewportChanged||r)&&(this.tree=t,this.decorations=this.buildDeco(e.view,n),this.decoratedTo=i.to)}buildDeco(e,t){if(!t||!this.tree.length)return H.none;let n=new Nt;for(let{from:r,to:i}of e.visibleRanges)gu(this.tree,t,(e,t,r)=>{n.add(e,t,this.markCache[r]||(this.markCache[r]=H.mark({class:r})))},r,i);return n.finish()}},Jd=Je.high(Zr.fromClass(qd,{decorations:e=>e.decorations})),Yd=Hd.define([{tag:Z.meta,color:`#404740`},{tag:Z.link,textDecoration:`underline`},{tag:Z.heading,textDecoration:`underline`,fontWeight:`bold`},{tag:Z.emphasis,fontStyle:`italic`},{tag:Z.strong,fontWeight:`bold`},{tag:Z.strikethrough,textDecoration:`line-through`},{tag:Z.keyword,color:`#708`},{tag:[Z.atom,Z.bool,Z.url,Z.contentSeparator,Z.labelName],color:`#219`},{tag:[Z.literal,Z.inserted],color:`#164`},{tag:[Z.string,Z.deleted],color:`#a11`},{tag:[Z.regexp,Z.escape,Z.special(Z.string)],color:`#e40`},{tag:Z.definition(Z.variableName),color:`#00f`},{tag:Z.local(Z.variableName),color:`#30a`},{tag:[Z.typeName,Z.namespace],color:`#085`},{tag:Z.className,color:`#167`},{tag:[Z.special(Z.variableName),Z.macroName],color:`#256`},{tag:Z.definition(Z.propertyName),color:`#00c`},{tag:Z.comment,color:`#940`},{tag:Z.invalid,color:`#f00`}]),Xd=q.baseTheme({"&.cm-focused .cm-matchingBracket":{backgroundColor:`#328c8252`},"&.cm-focused .cm-nonmatchingBracket":{backgroundColor:`#bb555544`}}),Zd=1e4,Qd=`()[]{}`,$d=F.define({combine(e){return Tt(e,{afterCursor:!0,brackets:Qd,maxScanDistance:Zd,renderMatch:nf})}}),ef=H.mark({class:`cm-matchingBracket`}),tf=H.mark({class:`cm-nonmatchingBracket`});function nf(e){let t=[],n=e.matched?ef:tf;return t.push(n.range(e.start.from,e.start.to)),e.end&&t.push(n.range(e.end.from,e.end.to)),t}function rf(e){let t=[],n=e.facet($d);for(let r of e.selection.ranges){if(!r.empty)continue;let i=uf(e,r.head,-1,n)||r.head>0&&uf(e,r.head-1,1,n)||n.afterCursor&&(uf(e,r.head,1,n)||r.head<e.doc.length&&uf(e,r.head+1,-1,n));i&&(t=t.concat(n.renderMatch(i,e)))}return H.set(t,!0)}var af=[Zr.fromClass(class{constructor(e){this.paused=!1,this.decorations=rf(e.state)}update(e){(e.docChanged||e.selectionSet||this.paused)&&(e.view.composing?(this.decorations=this.decorations.map(e.changes),this.paused=!0):(this.decorations=rf(e.state),this.paused=!1))}},{decorations:e=>e.decorations}),Xd];function of(e={}){return[$d.of(e),af]}var sf=new J;function cf(e,t,n){let r=e.prop(t<0?J.openedBy:J.closedBy);if(r)return r;if(e.name.length==1){let r=n.indexOf(e.name);if(r>-1&&r%2==+(t<0))return[n[r+t]]}return null}function lf(e){let t=e.type.prop(sf);return t?t(e.node):e}function uf(e,t,n,r={}){let i=r.maxScanDistance||Zd,a=r.brackets||Qd,o=Bu(e),s=o.resolveInner(t,n);for(let r=s;r;r=r.parent){let i=cf(r.type,n,a);if(i&&r.from<r.to){let o=lf(r);if(o&&(n>0?t>=o.from&&t<o.to:t>o.from&&t<=o.to))return df(e,t,n,r,o,i,a)}}return ff(e,t,n,o,s.type,i,a)}function df(e,t,n,r,i,a,o){let s=r.parent,c={from:i.from,to:i.to},l=0,u=s?.cursor();if(u&&(n<0?u.childBefore(r.from):u.childAfter(r.to)))do if(n<0?u.to<=r.from:u.from>=r.to){if(l==0&&a.indexOf(u.type.name)>-1&&u.from<u.to){let e=lf(u);return{start:c,end:e?{from:e.from,to:e.to}:void 0,matched:!0}}if(cf(u.type,n,o))l++;else if(cf(u.type,-n,o)){if(l==0){let e=lf(u);return{start:c,end:e&&e.from<e.to?{from:e.from,to:e.to}:void 0,matched:!1}}l--}}while(n<0?u.prevSibling():u.nextSibling());return{start:c,matched:!1}}function ff(e,t,n,r,i,a,o){if(n<0?!t:t==e.doc.length)return null;let s=n<0?e.sliceDoc(t-1,t):e.sliceDoc(t,t+1),c=o.indexOf(s);if(c<0||c%2==0!=n>0)return null;let l={from:n<0?t-1:t,to:n>0?t+1:t},u=e.doc.iterRange(t,n>0?e.doc.length:0),d=0;for(let e=0;!u.next().done&&e<=a;){let a=u.value;n<0&&(e+=a.length);let s=t+e*n;for(let e=n>0?0:a.length-1,t=n>0?a.length:-1;e!=t;e+=n){let t=o.indexOf(a[e]);if(!(t<0||r.resolveInner(s+e,1).type!=i)){if(t%2==0==n>0)d++;else if(d==1)return{start:l,end:{from:s+e,to:s+e+1},matched:t>>1==c>>1};else d--}}n>0&&(e+=a.length)}return u.done?{start:l,matched:!1}:null}function pf(e){return{name:e.name||``,token:e.token,blankLine:e.blankLine||(()=>{}),startState:e.startState||(()=>!0),copyState:e.copyState||mf,indent:e.indent||(()=>null),languageData:e.languageData||{},tokenTable:e.tokenTable||Sf,mergeTokens:e.mergeTokens!==!1}}function mf(e){if(typeof e!=`object`)return e;let t={};for(let n in e){let r=e[n];t[n]=r instanceof Array?r.slice():r}return t}var hf=new WeakMap,gf=class e extends Ru{constructor(e){let t=Iu(e.languageData),n=pf(e),r,i=new class extends ru{createParse(e,t,n){return new bf(r,e,t,n)}};super(t,i,[],e.name),this.topNode=Mf(t,this),r=this,this.streamParser=n,this.stateAfter=new J({perNode:!0}),this.tokenTable=e.tokenTable?new Of(n.tokenTable):kf}static define(t){return new e(t)}getIndent(e){let t,{overrideIndentation:n}=e.options;n&&(t=hf.get(e.state),t!=null&&t<e.pos-1e4&&(t=void 0));let r=_f(this,e.node.tree,e.node.from,e.node.from,t??e.pos),i,a;if(r?(a=r.state,i=r.pos+1):(a=this.streamParser.startState(e.unit),i=e.node.from),e.pos-i>1e4)return null;for(;i<e.pos;){let t=e.state.doc.lineAt(i),r=Math.min(e.pos,t.to);if(t.length){let i=n?n(t.from):-1,o=new Pu(t.text,e.state.tabSize,e.unit,i<0?void 0:i);for(;o.pos<r-t.from;)xf(this.streamParser.token,o,a)}else this.streamParser.blankLine(a,e.unit);if(r==e.pos)break;i=t.to+1}let o=e.lineAt(e.pos);return n&&t==null&&hf.set(e.state,o.from),this.streamParser.indent(a,/^\s*(.*)/.exec(o.text)[1],e)}get allowsNesting(){return!1}};function _f(e,t,n,r,i){let a=n>=r&&n+t.length<=i&&t.prop(e.stateAfter);if(a)return{state:e.streamParser.copyState(a),pos:n+t.length};for(let a=t.children.length-1;a>=0;a--){let o=t.children[a],s=n+t.positions[a],c=o instanceof Y&&s<i&&_f(e,o,s,r,i);if(c)return c}return null}function vf(e,t,n,r,i){if(i&&n<=0&&r>=t.length)return t;!i&&n==0&&t.type==e.topNode&&(i=!0);for(let a=t.children.length-1;a>=0;a--){let o=t.positions[a],s=t.children[a],c;if(o<r&&s instanceof Y){if(!(c=vf(e,s,n-o,r-o,i)))break;return i?new Y(t.type,t.children.slice(0,a).concat(c),t.positions.slice(0,a+1),o+c.length):c}}return null}function yf(e,t,n,r,i){for(let i of t){let t=i.from+(i.openStart?25:0),a=i.to-(i.openEnd?25:0),o=t<=n&&a>n&&_f(e,i.tree,0-i.offset,n,a),s;if(o&&o.pos<=r&&(s=vf(e,i.tree,n+i.offset,o.pos+i.offset,!1)))return{state:o.state,tree:s}}return{state:e.streamParser.startState(i?Qu(i):4),tree:Y.empty}}var bf=class{constructor(e,t,n,r){this.lang=e,this.input=t,this.fragments=n,this.ranges=r,this.stoppedAt=null,this.chunks=[],this.chunkPos=[],this.chunk=[],this.chunkReused=void 0,this.rangeIndex=0,this.to=r[r.length-1].to;let i=Uu.get(),a=r[0].from,{state:o,tree:s}=yf(e,n,a,this.to,i?.state);this.state=o,this.parsedPos=this.chunkStart=a+s.length;for(let e=0;e<s.children.length;e++)this.chunks.push(s.children[e]),this.chunkPos.push(s.positions[e]);i&&this.parsedPos<i.viewport.from-1e5&&r.some(e=>e.from<=i.viewport.from&&e.to>=i.viewport.from)&&(this.state=this.lang.streamParser.startState(Qu(i.state)),i.skipUntilInView(this.parsedPos,i.viewport.from),this.parsedPos=i.viewport.from),this.moveRangeIndex()}advance(){let e=Uu.get(),t=this.stoppedAt==null?this.to:Math.min(this.to,this.stoppedAt),n=Math.min(t,this.chunkStart+512);for(e&&(n=Math.min(n,e.viewport.to));this.parsedPos<n;)this.parseLine(e);return this.chunkStart<this.parsedPos&&this.finishChunk(),this.parsedPos>=t?this.finish():e&&this.parsedPos>=e.viewport.to?(e.skipUntilInView(this.parsedPos,t),this.finish()):null}stopAt(e){this.stoppedAt=e}lineAfter(e){let t=this.input.chunk(e);if(this.input.lineChunks)t==`
`&&(t=``);else{let e=t.indexOf(`
`);e>-1&&(t=t.slice(0,e))}return e+t.length<=this.to?t:t.slice(0,this.to-e)}nextLine(){let e=this.parsedPos,t=this.lineAfter(e),n=e+t.length;for(let e=this.rangeIndex;;){let r=this.ranges[e].to;if(r>=n||(t=t.slice(0,r-(n-t.length)),e++,e==this.ranges.length))break;let i=this.ranges[e].from,a=this.lineAfter(i);t+=a,n=i+a.length}return{line:t,end:n}}skipGapsTo(e,t,n){for(;;){let r=this.ranges[this.rangeIndex].to,i=e+t;if(n>0?r>i:r>=i)break;let a=this.ranges[++this.rangeIndex].from;t+=a-r}return t}moveRangeIndex(){for(;this.ranges[this.rangeIndex].to<this.parsedPos;)this.rangeIndex++}emitToken(e,t,n,r){let i=4;if(this.ranges.length>1){r=this.skipGapsTo(t,r,1),t+=r;let e=this.chunk.length;r=this.skipGapsTo(n,r,-1),n+=r,i+=this.chunk.length-e}let a=this.chunk.length-4;return this.lang.streamParser.mergeTokens&&i==4&&a>=0&&this.chunk[a]==e&&this.chunk[a+2]==t?this.chunk[a+2]=n:this.chunk.push(e,t,n,i),r}parseLine(e){let{line:t,end:n}=this.nextLine(),r=0,{streamParser:i}=this.lang,a=new Pu(t,e?e.state.tabSize:4,e?Qu(e.state):2);if(a.eol())i.blankLine(this.state,a.indentUnit);else for(;!a.eol();){let e=xf(i.token,a,this.state);if(e&&(r=this.emitToken(this.lang.tokenTable.resolve(e),this.parsedPos+a.start,this.parsedPos+a.pos,r)),a.start>1e4)break}this.parsedPos=n,this.moveRangeIndex(),this.parsedPos<this.to&&this.parsedPos++}finishChunk(){let e=Y.build({buffer:this.chunk,start:this.chunkStart,length:this.parsedPos-this.chunkStart,nodeSet:wf,topID:0,maxBufferLength:512,reused:this.chunkReused});e=new Y(e.type,e.children,e.positions,e.length,[[this.lang.stateAfter,this.lang.streamParser.copyState(this.state)]]),this.chunks.push(e),this.chunkPos.push(this.chunkStart-this.ranges[0].from),this.chunk=[],this.chunkReused=void 0,this.chunkStart=this.parsedPos}finish(){return new Y(this.lang.topNode,this.chunks,this.chunkPos,this.parsedPos-this.ranges[0].from).balance()}};function xf(e,t,n){t.start=t.pos;for(let r=0;r<10;r++){let r=e(t,n);if(t.pos>t.start)return r}throw Error(`Stream parser failed to advance stream.`)}var Sf=Object.create(null),Cf=[Ml.none],wf=new Nl(Cf),Tf=[],Ef=Object.create(null),Df=Object.create(null);for(let[e,t]of[[`variable`,`variableName`],[`variable-2`,`variableName.special`],[`string-2`,`string.special`],[`def`,`variableName.definition`],[`tag`,`tagName`],[`attribute`,`attributeName`],[`type`,`typeName`],[`builtin`,`variableName.standard`],[`qualifier`,`modifier`],[`error`,`invalid`],[`header`,`heading`],[`property`,`propertyName`]])Df[e]=jf(Sf,t);var Of=class{constructor(e){this.extra=e,this.table=Object.assign(Object.create(null),Df)}resolve(e){return e?this.table[e]||(this.table[e]=jf(this.extra,e)):0}},kf=new Of(Sf);function Af(e,t){Tf.indexOf(e)>-1||(Tf.push(e),console.warn(t))}function jf(e,t){let n=[];for(let r of t.split(` `)){let t=[];for(let n of r.split(`.`)){let r=e[n]||Z[n];r?typeof r==`function`?t.length?t=t.map(r):Af(n,`Modifier ${n} used at start of tag`):t.length?Af(n,`Tag ${n} used as modifier`):t=Array.isArray(r)?r:[r]:Af(n,`Unknown highlighting tag ${n}`)}for(let e of t)n.push(e)}if(!n.length)return 0;let r=t.replace(/ /g,`_`),i=r+` `+n.map(e=>e.id),a=Ef[i];if(a)return a.id;let o=Ef[i]=Ml.define({id:Cf.length,name:r,props:[du({[r]:n})]});return Cf.push(o),o.id}function Mf(e,t){let n=Ml.define({id:Cf.length,name:`Document`,props:[Fu.add(()=>e),nd.add(()=>e=>t.getIndent(e))],top:!0});return Cf.push(n),n}U.RTL,U.LTR;var Nf=e=>{let{state:t}=e,n=t.doc.lineAt(t.selection.main.from),r=Rf(e.state,n.from);return r.line?Ff(e):r.block?Lf(e):!1};function Pf(e,t){return({state:n,dispatch:r})=>{if(n.readOnly)return!1;let i=e(t,n);return i?(r(n.update(i)),!0):!1}}var Ff=Pf(Uf,0),If=Pf(Hf,0),Lf=Pf((e,t)=>Hf(e,t,Vf(t)),0);function Rf(e,t){let n=e.languageDataAt(`commentTokens`,t,1);return n.length?n[0]:{}}var zf=50;function Bf(e,{open:t,close:n},r,i){let a=e.sliceDoc(r-zf,r),o=e.sliceDoc(i,i+zf),s=/\s*$/.exec(a)[0].length,c=/^\s*/.exec(o)[0].length,l=a.length-s;if(a.slice(l-t.length,l)==t&&o.slice(c,c+n.length)==n)return{open:{pos:r-s,margin:s&&1},close:{pos:i+c,margin:c&&1}};let u,d;i-r<=100?u=d=e.sliceDoc(r,i):(u=e.sliceDoc(r,r+zf),d=e.sliceDoc(i-zf,i));let f=/^\s*/.exec(u)[0].length,p=/\s*$/.exec(d)[0].length,m=d.length-p-n.length;return u.slice(f,f+t.length)==t&&d.slice(m,m+n.length)==n?{open:{pos:r+f+t.length,margin:+!!/\s/.test(u.charAt(f+t.length))},close:{pos:i-p-n.length,margin:+!!/\s/.test(d.charAt(m-1))}}:null}function Vf(e){let t=[];for(let n of e.selection.ranges){let r=e.doc.lineAt(n.from),i=n.to<=r.to?r:e.doc.lineAt(n.to);i.from>r.from&&i.from==n.to&&(i=n.to==r.to+1?r:e.doc.lineAt(n.to-1));let a=t.length-1;a>=0&&t[a].to>r.from?t[a].to=i.to:t.push({from:r.from+/^\s*/.exec(r.text)[0].length,to:i.to})}return t}function Hf(e,t,n=t.selection.ranges){let r=n.map(e=>Rf(t,e.from).block);if(!r.every(e=>e))return null;let i=n.map((e,n)=>Bf(t,r[n],e.from,e.to));if(e!=2&&!i.every(e=>e))return{changes:t.changes(n.map((e,t)=>i[t]?[]:[{from:e.from,insert:r[t].open+` `},{from:e.to,insert:` `+r[t].close}]))};if(e!=1&&i.some(e=>e)){let e=[];for(let t=0,n;t<i.length;t++)if(n=i[t]){let i=r[t],{open:a,close:o}=n;e.push({from:a.pos-i.open.length,to:a.pos+a.margin},{from:o.pos-o.margin,to:o.pos+i.close.length})}return{changes:e}}return null}function Uf(e,t,n=t.selection.ranges){let r=[],i=-1;e:for(let{from:e,to:a}of n){let n=r.length,o=1e9,s;for(let n=e;n<=a;){let c=t.doc.lineAt(n);if(s==null&&(s=Rf(t,c.from).line,!s))continue e;if(c.from>i&&(e==a||a>c.from)){i=c.from;let e=/^\s*/.exec(c.text)[0].length,t=e==c.length,n=c.text.slice(e,e+s.length)==s?e:-1;e<c.text.length&&e<o&&(o=e),r.push({line:c,comment:n,token:s,indent:e,empty:t,single:!1})}n=c.to+1}if(o<1e9)for(let e=n;e<r.length;e++)r[e].indent<r[e].line.text.length&&(r[e].indent=o);r.length==n+1&&(r[n].single=!0)}if(e!=2&&r.some(e=>e.comment<0&&(!e.empty||e.single))){let e=[];for(let{line:t,token:n,indent:i,empty:a,single:o}of r)(o||!a)&&e.push({from:t.from+i,insert:n+` `});let n=t.changes(e);return{changes:n,selection:t.selection.map(n,1)}}if(e!=1&&r.some(e=>e.comment>=0)){let e=[];for(let{line:t,comment:n,token:i}of r)if(n>=0){let r=t.from+n,a=r+i.length;t.text[a-t.from]==` `&&a++,e.push({from:r,to:a})}return{changes:e}}return null}var Wf=lt.define(),Gf=lt.define(),Kf=F.define(),qf=F.define({combine(e){return Tt(e,{minDepth:100,newGroupDelay:500,joinToEvent:(e,t)=>t},{minDepth:Math.max,newGroupDelay:Math.min,joinToEvent:(e,t)=>(n,r)=>e(n,r)||t(n,r)})}}),Jf=Ge.define({create(){return pp.empty},update(e,t){let n=t.state.facet(qf),r=t.annotation(Wf);if(r){let i=tp.fromTransaction(t,r.selection),a=r.side,o=a==0?e.undone:e.done;return o=i?np(o,o.length,n.minDepth,i):cp(o,t.startState.selection),new pp(a==0?r.rest:o,a==0?o:r.rest)}let i=t.annotation(Gf);if((i==`full`||i==`before`)&&(e=e.isolate()),t.annotation(ft.addToHistory)===!1)return t.changes.empty?e:e.addMapping(t.changes.desc);let a=tp.fromTransaction(t),o=t.annotation(ft.time),s=t.annotation(ft.userEvent);return a?e=e.addChanges(a,o,s,n,t):t.selection&&(e=e.addSelection(t.startState.selection,o,s,n.newGroupDelay)),(i==`full`||i==`after`)&&(e=e.isolate()),e},toJSON(e){return{done:e.done.map(e=>e.toJSON()),undone:e.undone.map(e=>e.toJSON())}},fromJSON(e){return new pp(e.done.map(tp.fromJSON),e.undone.map(tp.fromJSON))}});function Yf(e={}){return[Jf,qf.of(e),q.domEventHandlers({beforeinput(e,t){let n=e.inputType==`historyUndo`?Zf:e.inputType==`historyRedo`?Qf:null;return n?(e.preventDefault(),n(t)):!1}})]}function Xf(e,t){return function({state:n,dispatch:r}){if(!t&&n.readOnly)return!1;let i=n.field(Jf,!1);if(!i)return!1;let a=i.pop(e,n,t);return a?(r(a),!0):!1}}var Zf=Xf(0,!1),Qf=Xf(1,!1),$f=Xf(0,!0),ep=Xf(1,!0),tp=class e{constructor(e,t,n,r,i){this.changes=e,this.effects=t,this.mapped=n,this.startSelection=r,this.selectionsAfter=i}setSelAfter(t){return new e(this.changes,this.effects,this.mapped,this.startSelection,t)}toJSON(){return{changes:this.changes?.toJSON(),mapped:this.mapped?.toJSON(),startSelection:this.startSelection?.toJSON(),selectionsAfter:this.selectionsAfter.map(e=>e.toJSON())}}static fromJSON(t){return new e(t.changes&&ke.fromJSON(t.changes),[],t.mapped&&Oe.fromJSON(t.mapped),t.startSelection&&P.fromJSON(t.startSelection),t.selectionsAfter.map(P.fromJSON))}static fromTransaction(t,n){let r=op;for(let e of t.startState.facet(Kf)){let n=e(t);n.length&&(r=r.concat(n))}return!r.length&&t.changes.empty?null:new e(t.changes.invert(t.startState.doc),r,void 0,n||t.startState.selection,op)}static selection(t){return new e(void 0,op,void 0,void 0,t)}};function np(e,t,n,r){let i=t+1>n+20?t-n-1:0,a=e.slice(i,t);return a.push(r),a}function rp(e,t){let n=[],r=!1;return e.iterChangedRanges((e,t)=>n.push(e,t)),t.iterChangedRanges((e,t,i,a)=>{for(let e=0;e<n.length;){let t=n[e++],o=n[e++];a>=t&&i<=o&&(r=!0)}}),r}function ip(e,t){return e.ranges.length==t.ranges.length&&e.ranges.filter((e,n)=>e.empty!=t.ranges[n].empty).length===0}function ap(e,t){return e.length?t.length?e.concat(t):e:t}var op=[],sp=200;function cp(e,t){if(e.length){let n=e[e.length-1],r=n.selectionsAfter.slice(Math.max(0,n.selectionsAfter.length-sp));return r.length&&r[r.length-1].eq(t)?e:(r.push(t),np(e,e.length-1,1e9,n.setSelAfter(r)))}return[tp.selection([t])]}function lp(e){let t=e[e.length-1],n=e.slice();return n[e.length-1]=t.setSelAfter(t.selectionsAfter.slice(0,t.selectionsAfter.length-1)),n}function up(e,t){if(!e.length)return e;let n=e.length,r=op;for(;n;){let i=dp(e[n-1],t,r);if(i.changes&&!i.changes.empty||i.effects.length){let t=e.slice(0,n);return t[n-1]=i,t}t=i.mapped,n--,r=i.selectionsAfter}return r.length?[tp.selection(r)]:op}function dp(e,t,n){let r=ap(e.selectionsAfter.length?e.selectionsAfter.map(e=>e.map(t)):op,n);if(!e.changes)return tp.selection(r);let i=e.changes.map(t),a=t.mapDesc(e.changes,!0),o=e.mapped?e.mapped.composeDesc(a):a;return new tp(i,I.mapEffects(e.effects,t),o,e.startSelection.map(a),r)}var fp=/^(input\.type|delete)($|\.)/,pp=class e{constructor(e,t,n=0,r=void 0){this.done=e,this.undone=t,this.prevTime=n,this.prevUserEvent=r}isolate(){return this.prevTime?new e(this.done,this.undone):this}addChanges(t,n,r,i,a){let o=this.done,s=o[o.length-1];return o=s&&s.changes&&!s.changes.empty&&t.changes&&(!r||fp.test(r))&&(!s.selectionsAfter.length&&n-this.prevTime<i.newGroupDelay&&i.joinToEvent(a,rp(s.changes,t.changes))||r==`input.type.compose`)?np(o,o.length-1,i.minDepth,new tp(t.changes.compose(s.changes),ap(I.mapEffects(t.effects,s.changes),s.effects),s.mapped,s.startSelection,op)):np(o,o.length,i.minDepth,t),new e(o,op,n,r)}addSelection(t,n,r,i){let a=this.done.length?this.done[this.done.length-1].selectionsAfter:op;return a.length>0&&n-this.prevTime<i&&r==this.prevUserEvent&&r&&/^select($|\.)/.test(r)&&ip(a[a.length-1],t)?this:new e(cp(this.done,t),this.undone,n,r)}addMapping(t){return new e(up(this.done,t),up(this.undone,t),this.prevTime,this.prevUserEvent)}pop(e,t,n){let r=e==0?this.done:this.undone;if(r.length==0)return null;let i=r[r.length-1],a=i.selectionsAfter[0]||(i.startSelection?i.startSelection.map(i.changes.invertedDesc,1):t.selection);if(n&&i.selectionsAfter.length)return t.update({selection:i.selectionsAfter[i.selectionsAfter.length-1],annotations:Wf.of({side:e,rest:lp(r),selection:a}),userEvent:e==0?`select.undo`:`select.redo`,scrollIntoView:!0});if(i.changes){let n=r.length==1?op:r.slice(0,r.length-1);return i.mapped&&(n=up(n,i.mapped)),t.update({changes:i.changes,selection:i.startSelection,effects:i.effects,annotations:Wf.of({side:e,rest:n,selection:a}),filter:!1,userEvent:e==0?`undo`:`redo`,scrollIntoView:!0})}return null}};pp.empty=new pp(op,op);var mp=[{key:`Mod-z`,run:Zf,preventDefault:!0},{key:`Mod-y`,mac:`Mod-Shift-z`,run:Qf,preventDefault:!0},{linux:`Ctrl-Shift-z`,run:Qf,preventDefault:!0},{key:`Mod-u`,run:$f,preventDefault:!0},{key:`Alt-u`,mac:`Mod-Shift-u`,run:ep,preventDefault:!0}];function hp(e,t){return P.create(e.ranges.map(t),e.mainIndex)}function gp(e,t){return e.update({selection:t,scrollIntoView:!0,userEvent:`select`})}function _p({state:e,dispatch:t},n){let r=hp(e.selection,n);return!r.eq(e.selection,!0)&&(t(gp(e,r)),!0)}function vp(e,t){return P.cursor(t?e.to:e.from)}function yp(e,t){return _p(e,n=>n.empty?e.moveByChar(n,t):vp(n,t))}function bp(e){return e.textDirectionAt(e.state.selection.main.head)==U.LTR}var xp=e=>yp(e,!bp(e)),Sp=e=>yp(e,bp(e));function Cp(e,t){return _p(e,n=>n.empty?e.moveByGroup(n,t):vp(n,t))}var wp=e=>Cp(e,!bp(e)),Tp=e=>Cp(e,bp(e));typeof Intl<`u`&&Intl.Segmenter;function Ep(e,t,n){if(t.type.prop(n))return!0;let r=t.to-t.from;return r&&(r>2||/[^\s,.;:]/.test(e.sliceDoc(t.from,t.to)))||t.firstChild}function Dp(e,t,n){let r=Bu(e).resolveInner(t.head),i=n?J.closedBy:J.openedBy;for(let a=t.head;;){let t=n?r.childAfter(a):r.childBefore(a);if(!t)break;Ep(e,t,i)?r=t:a=n?t.to:t.from}let a=r.type.prop(i),o,s;return s=a&&(o=n?uf(e,r.from,1):uf(e,r.to,-1))&&o.matched?n?o.end.to:o.end.from:n?r.to:r.from,P.cursor(s,n?-1:1)}var Op=e=>_p(e,t=>Dp(e.state,t,!bp(e))),kp=e=>_p(e,t=>Dp(e.state,t,bp(e)));function Ap(e,t){return _p(e,n=>{if(!n.empty)return vp(n,t);let r=e.moveVertically(n,t);return r.head==n.head?e.moveToLineBoundary(n,t):r})}var jp=e=>Ap(e,!1),Mp=e=>Ap(e,!0);function Np(e){let t=e.scrollDOM.clientHeight<e.scrollDOM.scrollHeight-2,n=0,r=0,i;if(t){for(let t of e.state.facet(q.scrollMargins)){let i=t(e);i?.top&&(n=Math.max(i?.top,n)),i?.bottom&&(r=Math.max(i?.bottom,r))}i=e.scrollDOM.clientHeight-n-r}else i=(e.dom.ownerDocument.defaultView||window).innerHeight;return{marginTop:n,marginBottom:r,selfScroll:t,height:Math.max(e.defaultLineHeight,i-5)}}function Pp(e,t){let n=Np(e),{state:r}=e,i=hp(r.selection,r=>r.empty?e.moveVertically(r,t,n.height):vp(r,t));if(i.eq(r.selection))return!1;let a;if(n.selfScroll){let t=e.coordsAtPos(r.selection.main.head),o=e.scrollDOM.getBoundingClientRect(),s=o.top+n.marginTop,c=o.bottom-n.marginBottom;t&&t.top>s&&t.bottom<c&&(a=q.scrollIntoView(i.main.head,{y:`start`,yMargin:t.top-s}))}return e.dispatch(gp(r,i),{effects:a}),!0}var Fp=e=>Pp(e,!1),Ip=e=>Pp(e,!0);function Lp(e,t,n){let r=e.lineBlockAt(t.head),i=e.moveToLineBoundary(t,n);if(i.head==t.head&&i.head!=(n?r.to:r.from)&&(i=e.moveToLineBoundary(t,n,!1)),!n&&i.head==r.from&&r.length){let n=/^\s*/.exec(e.state.sliceDoc(r.from,Math.min(r.from+100,r.to)))[0].length;n&&t.head!=r.from+n&&(i=P.cursor(r.from+n))}return i}var Rp=e=>_p(e,t=>Lp(e,t,!0)),zp=e=>_p(e,t=>Lp(e,t,!1)),Bp=e=>_p(e,t=>Lp(e,t,!bp(e))),Vp=e=>_p(e,t=>Lp(e,t,bp(e))),Hp=e=>_p(e,t=>e.moveToLineBoundary(t,!1,!1)),Up=e=>_p(e,t=>e.moveToLineBoundary(t,!0,!1));function Wp(e,t,n){let r=!1,i=hp(e.selection,t=>{let i=uf(e,t.head,-1)||uf(e,t.head,1)||t.head>0&&uf(e,t.head-1,1)||t.head<e.doc.length&&uf(e,t.head+1,-1);if(!i||!i.end)return t;r=!0;let a=i.start.from==t.head?i.end.to:i.end.from;return n?P.range(t.anchor,a):P.cursor(a)});return r?(t(gp(e,i)),!0):!1}var Gp=({state:e,dispatch:t})=>Wp(e,t,!1);function Kp(e,t,n){let r=hp(e.state.selection,e=>{e.undirectional&&e.head>=e.anchor!=t&&(e=P.range(e.head,e.anchor));let r=n(e);return P.range(e.anchor,r.head,r.goalColumn,r.bidiLevel||void 0,r.assoc)});return!r.eq(e.state.selection)&&(e.dispatch(gp(e.state,r)),!0)}function qp(e,t){return Kp(e,t,n=>e.moveByChar(n,t))}var Jp=e=>qp(e,!bp(e)),Yp=e=>qp(e,bp(e));function Xp(e,t){return Kp(e,t,n=>e.moveByGroup(n,t))}var Zp=e=>Xp(e,!bp(e)),Qp=e=>Xp(e,bp(e)),$p=e=>{let t=!bp(e);return Kp(e,t,n=>Dp(e.state,n,t))},em=e=>{let t=bp(e);return Kp(e,t,n=>Dp(e.state,n,t))};function tm(e,t){return Kp(e,t,n=>e.moveVertically(n,t))}var nm=e=>tm(e,!1),rm=e=>tm(e,!0);function im(e,t){return Kp(e,t,n=>e.moveVertically(n,t,Np(e).height))}var am=e=>im(e,!1),om=e=>im(e,!0),sm=e=>Kp(e,!0,t=>Lp(e,t,!0)),cm=e=>Kp(e,!1,t=>Lp(e,t,!1)),lm=e=>{let t=!bp(e);return Kp(e,t,n=>Lp(e,n,t))},um=e=>{let t=bp(e);return Kp(e,t,n=>Lp(e,n,t))},dm=e=>Kp(e,!1,t=>P.cursor(e.lineBlockAt(t.head).from)),fm=e=>Kp(e,!0,t=>P.cursor(e.lineBlockAt(t.head).to)),pm=({state:e,dispatch:t})=>(t(gp(e,{anchor:0})),!0),mm=({state:e,dispatch:t})=>(t(gp(e,{anchor:e.doc.length})),!0),hm=({state:e,dispatch:t})=>(t(gp(e,{anchor:e.selection.main.anchor,head:0})),!0),gm=({state:e,dispatch:t})=>(t(gp(e,{anchor:e.selection.main.anchor,head:e.doc.length})),!0),_m=({state:e,dispatch:t})=>(t(e.update({selection:{anchor:0,head:e.doc.length},userEvent:`select`})),!0),vm=({state:e,dispatch:t})=>{let n=Lm(e).map(({from:t,to:n})=>P.undirectionalRange(t,Math.min(n+1,e.doc.length)));return t(e.update({selection:P.create(n),userEvent:`select`})),!0},ym=({state:e,dispatch:t})=>{let n=hp(e.selection,t=>{let n=Bu(e),r=n.resolveStack(t.from,1);if(t.empty){let e=n.resolveStack(t.from,-1);e.node.from>=r.node.from&&e.node.to<=r.node.to&&(r=e)}for(let e=r;e;e=e.next){let{node:n}=e;if((n.from<t.from&&n.to>=t.to||n.to>t.to&&n.from<=t.from)&&e.next)return P.undirectionalRange(n.from,n.to)}return t});return!n.eq(e.selection)&&(t(gp(e,n)),!0)};function bm(e,t){let{state:n}=e,r=n.selection,i=n.selection.ranges.slice();for(let r of n.selection.ranges){let a=n.doc.lineAt(r.head);if(t?a.to<e.state.doc.length:a.from>0)for(let n=r;;){let r=e.moveVertically(n,t);if(r.head<a.from||r.head>a.to){i.some(e=>e.head==r.head)||i.push(r);break}if(r.head==n.head)break;n=r}}return i.length!=r.ranges.length&&(e.dispatch(gp(n,P.create(i,i.length-1))),!0)}var xm=e=>bm(e,!1),Sm=e=>bm(e,!0),Cm=({state:e,dispatch:t})=>{let n=e.selection,r=null;return n.ranges.length>1?r=P.create([n.main]):n.main.empty||(r=P.create([P.cursor(n.main.head)])),r?(t(gp(e,r)),!0):!1};function wm(e,t){if(e.state.readOnly)return!1;let n=`delete.selection`,{state:r}=e,i=r.changeByRange(r=>{let{from:i,to:a}=r;if(i==a){let o=t(r);o<i?(n=`delete.backward`,o=Tm(e,o,!1)):o>i&&(n=`delete.forward`,o=Tm(e,o,!0)),i=Math.min(i,o),a=Math.max(a,o)}else i=Tm(e,i,!1),a=Tm(e,a,!0);return i==a?{range:r}:{changes:{from:i,to:a},range:P.cursor(i,i<r.head?-1:1)}});return!i.changes.empty&&(e.dispatch(r.update(i,{scrollIntoView:!0,userEvent:n,effects:n==`delete.selection`?q.announce.of(r.phrase(`Selection deleted`)):void 0})),!0)}function Tm(e,t,n){if(e instanceof q)for(let r of e.state.facet(q.atomicRanges).map(t=>t(e)))r.between(t,t,(e,r)=>{e<t&&r>t&&(t=n?r:e)});return t}var Em=(e,t,n)=>wm(e,r=>{let i=r.from,{state:a}=e,o=a.doc.lineAt(i),s,c;if(n&&!t&&i>o.from&&i<o.from+200&&!/[^ \t]/.test(s=o.text.slice(0,i-o.from))){if(s[s.length-1]==`	`)return i-1;let e=Wt(s,a.tabSize)%Qu(a)||Qu(a);for(let t=0;t<e&&s[s.length-1-t]==` `;t++)i--;c=i}else c=Se(o.text,i-o.from,t,t)+o.from,c==i&&o.number!=(t?a.doc.lines:1)?c+=t?1:-1:!t&&/[\ufe00-\ufe0f]/.test(o.text.slice(c-o.from,i-o.from))&&(c=Se(o.text,c-o.from,!1,!1)+o.from);return c}),Dm=e=>Em(e,!1,!0),Om=e=>Em(e,!0,!1),km=(e,t)=>wm(e,n=>{let r=n.head,{state:i}=e,a=i.doc.lineAt(r),o=i.charCategorizer(r);for(let e=null;;){if(r==(t?a.to:a.from)){r==n.head&&a.number!=(t?i.doc.lines:1)&&(r+=t?1:-1);break}let s=Se(a.text,r-a.from,t)+a.from,c=a.text.slice(Math.min(r,s)-a.from,Math.max(r,s)-a.from),l=o(c);if(e!=null&&l!=e)break;(c!=` `||r!=n.head)&&(e=l),r=s}return r}),Am=e=>km(e,!1),jm=e=>km(e,!0),Mm=e=>wm(e,t=>{let n=e.lineBlockAt(t.head).to;return t.head<n?n:Math.min(e.state.doc.length,t.head+1)}),Nm=e=>wm(e,t=>{let n=e.moveToLineBoundary(t,!1).head;return t.head>n?n:Math.max(0,t.head-1)}),Pm=e=>wm(e,t=>{let n=e.moveToLineBoundary(t,!0).head;return t.head<n?n:Math.min(e.state.doc.length,t.head+1)}),Fm=({state:e,dispatch:t})=>{if(e.readOnly)return!1;let n=e.changeByRange(e=>({changes:{from:e.from,to:e.to,insert:k.of([``,``])},range:P.cursor(e.from)}));return t(e.update(n,{scrollIntoView:!0,userEvent:`input`})),!0},Im=({state:e,dispatch:t})=>{if(e.readOnly)return!1;let n=e.changeByRange(t=>{if(!t.empty||t.from==0||t.from==e.doc.length)return{range:t};let n=t.from,r=e.doc.lineAt(n),i=n==r.from?n-1:Se(r.text,n-r.from,!1)+r.from,a=n==r.to?n+1:Se(r.text,n-r.from,!0)+r.from;return{changes:{from:i,to:a,insert:e.doc.slice(n,a).append(e.doc.slice(i,n))},range:P.cursor(a)}});return!n.changes.empty&&(t(e.update(n,{scrollIntoView:!0,userEvent:`move.character`})),!0)};function Lm(e){let t=[],n=-1;for(let r of e.selection.ranges){let i=e.doc.lineAt(r.from),a=e.doc.lineAt(r.to);if(!r.empty&&r.to==a.from&&(a=e.doc.lineAt(r.to-1)),n>=i.number){let e=t[t.length-1];e.to=a.to,e.ranges.push(r)}else t.push({from:i.from,to:a.to,ranges:[r]});n=a.number+1}return t}function Rm(e,t,n){if(e.readOnly)return!1;let r=[],i=[];for(let t of Lm(e)){if(n?t.to==e.doc.length:t.from==0)continue;let a=e.doc.lineAt(n?t.to+1:t.from-1),o=a.length+1;if(n){r.push({from:t.to,to:a.to},{from:t.from,insert:a.text+e.lineBreak});for(let n of t.ranges)i.push(P.range(Math.min(e.doc.length,n.anchor+o),Math.min(e.doc.length,n.head+o)))}else{r.push({from:a.from,to:t.from},{from:t.to,insert:e.lineBreak+a.text});for(let e of t.ranges)i.push(P.range(e.anchor-o,e.head-o))}}return r.length?(t(e.update({changes:r,scrollIntoView:!0,selection:P.create(i,e.selection.mainIndex),userEvent:`move.line`})),!0):!1}var zm=({state:e,dispatch:t})=>Rm(e,t,!1),Bm=({state:e,dispatch:t})=>Rm(e,t,!0);function Vm(e,t,n){if(e.readOnly)return!1;let r=[];for(let t of Lm(e))n?r.push({from:t.from,insert:e.doc.slice(t.from,t.to)+e.lineBreak}):r.push({from:t.to,insert:e.lineBreak+e.doc.slice(t.from,t.to)});let i=e.changes(r);return t(e.update({changes:i,selection:e.selection.map(i,n?1:-1),scrollIntoView:!0,userEvent:`input.copyline`})),!0}var Hm=({state:e,dispatch:t})=>Vm(e,t,!1),Um=({state:e,dispatch:t})=>Vm(e,t,!0),Wm=e=>{if(e.state.readOnly)return!1;let{state:t}=e,n=t.changes(Lm(t).map(({from:e,to:n})=>(e>0?e--:n<t.doc.length&&n++,{from:e,to:n}))),r=hp(t.selection,t=>{let n;if(e.lineWrapping){let r=e.lineBlockAt(t.head),i=e.coordsAtPos(t.head,t.assoc||1);i&&(n=r.bottom+e.documentTop-i.bottom+e.defaultLineHeight/2)}return e.moveVertically(t,!0,n)}).map(n);return e.dispatch({changes:n,selection:r,scrollIntoView:!0,userEvent:`delete.line`}),!0};function Gm(e,t){if(/\(\)|\[\]|\{\}/.test(e.sliceDoc(t-1,t+1)))return{from:t,to:t};let n=Bu(e).resolveInner(t),r=n.childBefore(t),i=n.childAfter(t),a;return r&&i&&r.to<=t&&i.from>=t&&(a=r.type.prop(J.closedBy))&&a.indexOf(i.name)>-1&&e.doc.lineAt(r.to).from==e.doc.lineAt(i.from).from&&!/\S/.test(e.sliceDoc(r.to,i.from))?{from:r.to,to:i.from}:null}var Km=Jm(!1),qm=Jm(!0);function Jm(e){return({state:t,dispatch:n})=>{if(t.readOnly)return!1;let r=t.changeByRange(n=>{let{from:r,to:i}=n,a=t.doc.lineAt(r),o=!e&&r==i&&Gm(t,r);e&&(r=i=(i<=a.to?a:t.doc.lineAt(i)).to);let s=new td(t,{simulateBreak:r,simulateDoubleBreak:!!o}),c=ed(s,r);for(c??=Wt(/^\s*/.exec(t.doc.lineAt(r).text)[0],t.tabSize);i<a.to&&/\s/.test(a.text[i-a.from]);)i++;o?{from:r,to:i}=o:r>a.from&&r<a.from+100&&!/\S/.test(a.text.slice(0,r))&&(r=a.from);let l=[``,$u(t,c)];return o&&l.push($u(t,s.lineIndent(a.from,-1))),{changes:{from:r,to:i,insert:k.of(l)},range:P.cursor(r+1+l[1].length)}});return n(t.update(r,{scrollIntoView:!0,userEvent:`input`})),!0}}function Ym(e,t){let n=-1;return e.changeByRange(r=>{let i=[];for(let a=r.from;a<=r.to;){let o=e.doc.lineAt(a);o.number>n&&(r.empty||r.to>o.from)&&(t(o,i,r),n=o.number),a=o.to+1}let a=e.changes(i);return{changes:i,range:P.range(a.mapPos(r.anchor,1),a.mapPos(r.head,1))}})}var Xm=({state:e,dispatch:t})=>{if(e.readOnly)return!1;let n=Object.create(null),r=new td(e,{overrideIndentation:e=>n[e]??-1}),i=Ym(e,(t,i,a)=>{let o=ed(r,t.from);if(o==null)return;/\S/.test(t.text)||(o=0);let s=/^\s*/.exec(t.text)[0],c=$u(e,o);(s!=c||a.from<t.from+s.length)&&(n[t.from]=o,i.push({from:t.from,to:t.from+s.length,insert:c}))});return i.changes.empty||t(e.update(i,{userEvent:`indent`})),!0},Zm=({state:e,dispatch:t})=>!e.readOnly&&(t(e.update(Ym(e,(t,n)=>{n.push({from:t.from,insert:e.facet(Zu)})}),{userEvent:`input.indent`})),!0),Qm=({state:e,dispatch:t})=>!e.readOnly&&(t(e.update(Ym(e,(t,n)=>{let r=/^\s*/.exec(t.text)[0];if(!r)return;let i=Wt(r,e.tabSize),a=0,o=$u(e,Math.max(0,i-Qu(e)));for(;a<r.length&&a<o.length&&r.charCodeAt(a)==o.charCodeAt(a);)a++;n.push({from:t.from+a,to:t.from+r.length,insert:o.slice(a)})}),{userEvent:`delete.dedent`})),!0),$m=e=>(e.setTabFocusMode(),!0),eh=[{key:`Ctrl-b`,run:xp,shift:Jp,preventDefault:!0},{key:`Ctrl-f`,run:Sp,shift:Yp},{key:`Ctrl-p`,run:jp,shift:nm},{key:`Ctrl-n`,run:Mp,shift:rm},{key:`Ctrl-a`,run:Hp,shift:dm},{key:`Ctrl-e`,run:Up,shift:fm},{key:`Ctrl-d`,run:Om},{key:`Ctrl-h`,run:Dm},{key:`Ctrl-k`,run:Mm},{key:`Ctrl-Alt-h`,run:Am},{key:`Ctrl-o`,run:Fm},{key:`Ctrl-t`,run:Im},{key:`Ctrl-v`,run:Ip}],th=[{key:`ArrowLeft`,run:xp,shift:Jp,preventDefault:!0},{key:`Mod-ArrowLeft`,mac:`Alt-ArrowLeft`,run:wp,shift:Zp,preventDefault:!0},{mac:`Cmd-ArrowLeft`,run:Bp,shift:lm,preventDefault:!0},{key:`ArrowRight`,run:Sp,shift:Yp,preventDefault:!0},{key:`Mod-ArrowRight`,mac:`Alt-ArrowRight`,run:Tp,shift:Qp,preventDefault:!0},{mac:`Cmd-ArrowRight`,run:Vp,shift:um,preventDefault:!0},{key:`ArrowUp`,run:jp,shift:nm,preventDefault:!0},{mac:`Cmd-ArrowUp`,run:pm,shift:hm},{mac:`Ctrl-ArrowUp`,run:Fp,shift:am},{key:`ArrowDown`,run:Mp,shift:rm,preventDefault:!0},{mac:`Cmd-ArrowDown`,run:mm,shift:gm},{mac:`Ctrl-ArrowDown`,run:Ip,shift:om},{key:`PageUp`,run:Fp,shift:am},{key:`PageDown`,run:Ip,shift:om},{key:`Home`,run:zp,shift:cm,preventDefault:!0},{key:`Mod-Home`,run:pm,shift:hm},{key:`End`,run:Rp,shift:sm,preventDefault:!0},{key:`Mod-End`,run:mm,shift:gm},{key:`Enter`,run:Km,shift:Km},{key:`Mod-a`,run:_m},{key:`Backspace`,run:Dm,shift:Dm,preventDefault:!0},{key:`Delete`,run:Om,preventDefault:!0},{key:`Mod-Backspace`,mac:`Alt-Backspace`,run:Am,preventDefault:!0},{key:`Mod-Delete`,mac:`Alt-Delete`,run:jm,preventDefault:!0},{mac:`Mod-Backspace`,run:Nm,preventDefault:!0},{mac:`Mod-Delete`,run:Pm,preventDefault:!0}].concat(eh.map(e=>({mac:e.key,run:e.run,shift:e.shift}))),nh=[{key:`Alt-ArrowLeft`,mac:`Ctrl-ArrowLeft`,run:Op,shift:$p},{key:`Alt-ArrowRight`,mac:`Ctrl-ArrowRight`,run:kp,shift:em},{key:`Alt-ArrowUp`,run:zm},{key:`Shift-Alt-ArrowUp`,run:Hm},{key:`Alt-ArrowDown`,run:Bm},{key:`Shift-Alt-ArrowDown`,run:Um},{key:`Mod-Alt-ArrowUp`,run:xm},{key:`Mod-Alt-ArrowDown`,run:Sm},{key:`Escape`,run:Cm},{key:`Mod-Enter`,run:qm},{key:`Alt-l`,mac:`Ctrl-l`,run:vm},{key:`Mod-i`,run:ym,preventDefault:!0},{key:`Mod-[`,run:Qm},{key:`Mod-]`,run:Zm},{key:`Mod-Alt-\\`,run:Xm},{key:`Shift-Mod-k`,run:Wm},{key:`Shift-Mod-\\`,run:Gp},{key:`Mod-/`,run:Nf},{key:`Alt-A`,mac:`Ctrl-A`,run:If},{key:`Ctrl-m`,mac:`Shift-Alt-m`,run:$m}].concat(th),rh={key:`Tab`,run:Zm,shift:Qm},ih=typeof String.prototype.normalize==`function`?e=>e.normalize(`NFKD`):e=>e,ah=class{constructor(e,t,n=0,r=e.length,i,a){this.test=a,this.value={from:0,to:0,precise:!1},this.done=!1,this.matches=[],this.buffer=``,this.bufferPos=0,this.iter=e.iterRange(n,r),this.bufferStart=n,this.normalize=i?e=>i(ih(e)):ih,this.query=this.normalize(t)}peek(){if(this.bufferPos==this.buffer.length){if(this.bufferStart+=this.buffer.length,this.iter.next(),this.iter.done)return-1;this.bufferPos=0,this.buffer=this.iter.value}return M(this.buffer,this.bufferPos)}next(){for(;this.matches.length;)this.matches.pop();return this.nextOverlapping()}nextOverlapping(){for(;;){let e=this.peek();if(e<0)return this.done=!0,this;let t=Te(e),n=this.bufferStart+this.bufferPos;this.bufferPos+=Ee(e);let r=this.normalize(t);if(r.length)for(let e=0,i=n,a=!0;;e++){let n=r.charCodeAt(e),o=this.match(n,i,a,this.bufferPos+this.bufferStart,e==r.length-1);if(o)return this.value=o,this;if(e==r.length-1)break;a&&e<t.length&&t.charCodeAt(e)==n?i++:a=!1}}}match(e,t,n,r,i){let a=null;for(let t=0;t<this.matches.length;){let n=this.matches[t],o=!1;this.query.charCodeAt(n.index)==e&&(n.index==this.query.length-1?a={from:n.from,to:r,precise:i&&n.precise}:(n.index++,o=!0)),o?t++:this.matches.splice(t,1)}return this.query.charCodeAt(0)==e&&(this.query.length==1?a={from:t,to:r,precise:n&&i}:this.matches.push({from:t,index:1,precise:n})),a&&this.test&&!this.test(a.from,a.to,this.buffer,this.bufferStart)&&(a=null),a}};typeof Symbol<`u`&&(ah.prototype[Symbol.iterator]=function(){return this});var oh={from:-1,to:-1,match:/.*/.exec(``),precise:!0},sh=`gm`+(/x/.unicode==null?``:`u`),ch=class{constructor(e,t,n,r=0,i=e.length){if(this.text=e,this.to=i,this.curLine=``,this.done=!1,this.value=oh,/\\[sWDnr]|\n|\r|\[\^/.test(t))return new dh(e,t,n,r,i);this.re=new RegExp(t,sh+(n?.ignoreCase?`i`:``)),this.test=n?.test,this.iter=e.iter();let a=e.lineAt(r);this.curLineStart=a.from,this.matchPos=ph(e,r),this.getLine(this.curLineStart)}getLine(e){this.iter.next(e),this.iter.lineBreak?this.curLine=``:(this.curLine=this.iter.value,this.curLineStart+this.curLine.length>this.to&&(this.curLine=this.curLine.slice(0,this.to-this.curLineStart)),this.iter.next())}nextLine(){this.curLineStart=this.curLineStart+this.curLine.length+1,this.curLineStart>this.to?this.curLine=``:this.getLine(0)}next(){for(let e=this.matchPos-this.curLineStart;;){this.re.lastIndex=e;let t=this.matchPos<=this.to&&this.re.exec(this.curLine);if(t){let n=this.curLineStart+t.index,r=n+t[0].length;if(this.matchPos=ph(this.text,r+ +(n==r)),n==this.curLineStart+this.curLine.length&&this.nextLine(),(n<r||n>this.value.to)&&(!this.test||this.test(n,r,t)))return this.value={from:n,to:r,precise:!0,match:t},this;e=this.matchPos-this.curLineStart}else if(this.curLineStart+this.curLine.length<this.to)this.nextLine(),e=0;else return this.done=!0,this}}},lh=new WeakMap,uh=class e{constructor(e,t){this.from=e,this.text=t}get to(){return this.from+this.text.length}static get(t,n,r){let i=lh.get(t);if(!i||i.from>=r||i.to<=n){let i=new e(n,t.sliceString(n,r));return lh.set(t,i),i}if(i.from==n&&i.to==r)return i;let{text:a,from:o}=i;return o>n&&(a=t.sliceString(n,o)+a,o=n),i.to<r&&(a+=t.sliceString(i.to,r)),lh.set(t,new e(o,a)),new e(n,a.slice(n-o,r-o))}},dh=class{constructor(e,t,n,r,i){this.text=e,this.to=i,this.done=!1,this.value=oh,this.matchPos=ph(e,r),this.re=new RegExp(t,sh+(n?.ignoreCase?`i`:``)),this.test=n?.test,this.flat=uh.get(e,r,this.chunkEnd(r+5e3))}chunkEnd(e){return e>=this.to?this.to:this.text.lineAt(e).to}next(){for(;;){let e=this.re.lastIndex=this.matchPos-this.flat.from,t=this.re.exec(this.flat.text);if(t&&!t[0]&&t.index==e&&(this.re.lastIndex=e+1,t=this.re.exec(this.flat.text)),t){let e=this.flat.from+t.index,n=e+t[0].length;if((this.flat.to>=this.to||t.index+t[0].length<=this.flat.text.length-10)&&(!this.test||this.test(e,n,t)))return this.value={from:e,to:n,precise:!0,match:t},this.matchPos=ph(this.text,n+ +(e==n)),this}if(this.flat.to==this.to)return this.done=!0,this;this.flat=uh.get(this.text,this.flat.from,this.chunkEnd(this.flat.from+this.flat.text.length*2))}}};typeof Symbol<`u`&&(ch.prototype[Symbol.iterator]=dh.prototype[Symbol.iterator]=function(){return this});function fh(e){try{return new RegExp(e,sh),!0}catch{return!1}}function ph(e,t){if(t>=e.length)return t;let n=e.lineAt(t),r;for(;t<n.to&&(r=n.text.charCodeAt(t-n.from))>=56320&&r<57344;)t++;return t}var mh=e=>{let t=Xc(e,`cm-goto-line`);if(t){let e=t.dom.querySelector(`input[type=text]`);return e&&e.select(),!0}let{state:n}=e,r=String(n.doc.lineAt(e.state.selection.main.head).number),{close:i,result:a}=Yc(e,{class:`cm-goto-line`,label:n.phrase(`Go to line`),input:{type:`text`,name:`line`,value:r},focus:!0,submitLabel:n.phrase(`go`)});return a.then(t=>{let r=t&&/^([+-])?(\d+)?(:\d+)?(%)?$/.exec(t.elements.line.value);if(!r){e.dispatch({effects:i});return}let a=n.doc.lineAt(n.selection.main.head),[,o,s,c,l]=r,u=c?+c.slice(1):0,d=s?+s:a.number;if(s&&l){let e=d/100;o&&(e=e*(o==`-`?-1:1)+a.number/n.doc.lines),d=Math.round(n.doc.lines*e)}else s&&o&&(d=d*(o==`-`?-1:1)+a.number);let f=n.doc.line(Math.max(1,Math.min(n.doc.lines,d))),p=P.cursor(f.from+Math.max(0,Math.min(u,f.length)));e.dispatch({effects:[i,q.scrollIntoView(p.from,{y:`center`})],selection:p})}),!0},hh={highlightWordAroundCursor:!1,minSelectionLength:1,maxMatches:100,wholeWords:!1},gh=F.define({combine(e){return Tt(e,hh,{highlightWordAroundCursor:(e,t)=>e||t,minSelectionLength:Math.min,maxMatches:Math.min})}});function _h(e){let t=[Ch,Sh];return e&&t.push(gh.of(e)),t}var vh=H.mark({class:`cm-selectionMatch`}),yh=H.mark({class:`cm-selectionMatch cm-selectionMatch-main`});function bh(e,t,n,r){return(n==0||e(t.sliceDoc(n-1,n))!=L.Word)&&(r==t.doc.length||e(t.sliceDoc(r,r+1))!=L.Word)}function xh(e,t,n,r){return e(t.sliceDoc(n,n+1))==L.Word&&e(t.sliceDoc(r-1,r))==L.Word}var Sh=Zr.fromClass(class{constructor(e){this.decorations=this.getDeco(e)}update(e){(e.selectionSet||e.docChanged||e.viewportChanged)&&(this.decorations=this.getDeco(e.view))}getDeco(e){let t=e.state.facet(gh),{state:n}=e,r=n.selection;if(r.ranges.length>1)return H.none;let i=r.main,a,o=null;if(i.empty){if(!t.highlightWordAroundCursor)return H.none;let e=n.wordAt(i.head);if(!e)return H.none;o=n.charCategorizer(i.head),a=n.sliceDoc(e.from,e.to)}else{let e=i.to-i.from;if(e<t.minSelectionLength||e>200)return H.none;if(t.wholeWords){if(a=n.sliceDoc(i.from,i.to),o=n.charCategorizer(i.head),!(bh(o,n,i.from,i.to)&&xh(o,n,i.from,i.to)))return H.none}else if(a=n.sliceDoc(i.from,i.to),!a)return H.none}let s=[];for(let r of e.visibleRanges){let e=new ah(n.doc,a,r.from,r.to);for(;!e.next().done;){let{from:r,to:a}=e.value;if((!o||bh(o,n,r,a))&&(i.empty&&r<=i.from&&a>=i.to?s.push(yh.range(r,a)):(r>=i.to||a<=i.from)&&s.push(vh.range(r,a)),s.length>t.maxMatches))return H.none}}return H.set(s)}},{decorations:e=>e.decorations}),Ch=q.baseTheme({".cm-selectionMatch":{backgroundColor:`#99ff7780`},".cm-searchMatch .cm-selectionMatch":{backgroundColor:`transparent`}}),wh=({state:e,dispatch:t})=>{let{selection:n}=e,r=P.create(n.ranges.map(t=>e.wordAt(t.head)||P.cursor(t.head)),n.mainIndex);return!r.eq(n)&&(t(e.update({selection:r})),!0)};function Th(e,t){let{main:n,ranges:r}=e.selection,i=e.wordAt(n.head),a=i&&i.from==n.from&&i.to==n.to;for(let n=!1,i=new ah(e.doc,t,r[r.length-1].to);;)if(i.next(),i.done){if(n)return null;i=new ah(e.doc,t,0,Math.max(0,r[r.length-1].from-1)),n=!0}else{if(n&&r.some(e=>e.from==i.value.from))continue;if(a){let t=e.wordAt(i.value.from);if(!t||t.from!=i.value.from||t.to!=i.value.to)continue}return i.value}}var Eh=({state:e,dispatch:t})=>{let{ranges:n}=e.selection;if(n.some(e=>e.from===e.to))return wh({state:e,dispatch:t});let r=e.sliceDoc(n[0].from,n[0].to);if(e.selection.ranges.some(t=>e.sliceDoc(t.from,t.to)!=r))return!1;let i=Th(e,r);return i?(t(e.update({selection:e.selection.addRange(P.range(i.from,i.to),!1),effects:q.scrollIntoView(i.to)})),!0):!1},Dh=F.define({combine(e){return Tt(e,{top:!1,caseSensitive:!1,literal:!1,regexp:!1,wholeWord:!1,createPanel:e=>new sg(e),scrollToMatch:e=>q.scrollIntoView(e)})}}),Oh=class{constructor(e){this.search=e.search,this.caseSensitive=!!e.caseSensitive,this.literal=!!e.literal,this.regexp=!!e.regexp,this.replace=e.replace||``,this.valid=!!this.search&&(!this.regexp||fh(this.search)),this.unquoted=this.unquote(this.search),this.wholeWord=!!e.wholeWord,this.test=e.test}unquote(e){return this.literal?e:e.replace(/\\([nrt\\])/g,(e,t)=>t==`n`?`
`:t==`r`?`\r`:t==`t`?`	`:`\\`)}eq(e){return this.search==e.search&&this.replace==e.replace&&this.caseSensitive==e.caseSensitive&&this.regexp==e.regexp&&this.wholeWord==e.wholeWord&&this.test==e.test}create(){return this.regexp?new zh(this):new Nh(this)}getCursor(e,t=0,n){let r=e.doc?e:R.create({doc:e});return n??=r.doc.length,this.regexp?Fh(this,r,t,n):jh(this,r,t,n)}},kh=class{constructor(e){this.spec=e}};function Ah(e,t,n){return(r,i,a,o)=>n&&!n(r,i,a,o)?!1:e(r>=o&&i<=o+a.length?a.slice(r-o,i-o):t.doc.sliceString(r,i),t,r,i)}function jh(e,t,n,r){let i;return e.wholeWord&&(i=Mh(t.doc,t.charCategorizer(t.selection.main.head))),e.test&&(i=Ah(e.test,t,i)),new ah(t.doc,e.unquoted,n,r,e.caseSensitive?void 0:e=>e.toLowerCase(),i)}function Mh(e,t){return(n,r,i,a)=>((a>n||a+i.length<r)&&(a=Math.max(0,n-2),i=e.sliceString(a,Math.min(e.length,r+2))),(t(Ih(i,n-a))!=L.Word||t(Lh(i,n-a))!=L.Word)&&(t(Lh(i,r-a))!=L.Word||t(Ih(i,r-a))!=L.Word))}var Nh=class extends kh{constructor(e){super(e)}nextMatch(e,t,n){let r=jh(this.spec,e,n,e.doc.length).nextOverlapping();if(r.done){let n=Math.min(e.doc.length,t+this.spec.unquoted.length);r=jh(this.spec,e,0,n).nextOverlapping()}return r.done||r.value.from==t&&r.value.to==n?null:r.value}prevMatchInRange(e,t,n){for(let r=n;;){let n=Math.max(t,r-1e4-this.spec.unquoted.length),i=jh(this.spec,e,n,r),a=null;for(;!i.nextOverlapping().done;)a=i.value;if(a)return a;if(n==t)return null;r-=1e4}}prevMatch(e,t,n){let r=this.prevMatchInRange(e,0,t);return r||=this.prevMatchInRange(e,Math.max(0,n-this.spec.unquoted.length),e.doc.length),r&&(r.from!=t||r.to!=n)?r:null}getReplacement(e){return this.spec.unquote(this.spec.replace)}matchAll(e,t){let n=jh(this.spec,e,0,e.doc.length),r=[];for(;!n.next().done;){if(r.length>=t)return null;r.push(n.value)}return r}highlight(e,t,n,r){let i=jh(this.spec,e,Math.max(0,t-this.spec.unquoted.length),Math.min(n+this.spec.unquoted.length,e.doc.length));for(;!i.next().done;)r(i.value.from,i.value.to)}};function Ph(e,t,n){return(r,i,a)=>(!n||n(r,i,a))&&e(a[0],t,r,i)}function Fh(e,t,n,r){let i;return e.wholeWord&&(i=Rh(t.charCategorizer(t.selection.main.head))),e.test&&(i=Ph(e.test,t,i)),new ch(t.doc,e.search,{ignoreCase:!e.caseSensitive,test:i},n,r)}function Ih(e,t){return e.slice(Se(e,t,!1),t)}function Lh(e,t){return e.slice(t,Se(e,t))}function Rh(e){return(t,n,r)=>!r[0].length||(e(Ih(r.input,r.index))!=L.Word||e(Lh(r.input,r.index))!=L.Word)&&(e(Lh(r.input,r.index+r[0].length))!=L.Word||e(Ih(r.input,r.index+r[0].length))!=L.Word)}var zh=class extends kh{nextMatch(e,t,n){let r=Fh(this.spec,e,n,e.doc.length).next();return r.done&&(r=Fh(this.spec,e,0,t).next()),r.done?null:r.value}prevMatchInRange(e,t,n){for(let r=1;;r++){let i=Math.max(t,n-r*1e4),a=Fh(this.spec,e,i,n),o=null;for(;!a.next().done;)o=a.value;if(o&&(i==t||o.from>i+10))return o;if(i==t)return null}}prevMatch(e,t,n){return this.prevMatchInRange(e,0,t)||this.prevMatchInRange(e,n,e.doc.length)}getReplacement(e){return this.spec.unquote(this.spec.replace).replace(/\$([$&]|\d+)/g,(t,n)=>{if(n==`&`)return e.match[0];if(n==`$`)return`$`;for(let t=n.length;t>0;t--){let r=+n.slice(0,t);if(r>0&&r<e.match.length)return e.match[r]+n.slice(t)}return t})}matchAll(e,t){let n=Fh(this.spec,e,0,e.doc.length),r=[];for(;!n.next().done;){if(r.length>=t)return null;r.push(n.value)}return r}highlight(e,t,n,r){let i=Fh(this.spec,e,Math.max(0,t-250),Math.min(n+250,e.doc.length));for(;!i.next().done;)r(i.value.from,i.value.to)}},Bh=I.define(),Vh=I.define(),Hh=Ge.define({create(e){return new Uh(tg(e).create(),null)},update(e,t){for(let n of t.effects)n.is(Bh)?e=new Uh(n.value.create(),e.panel):n.is(Vh)&&(e=new Uh(e.query,n.value?eg:null));return e},provide:e=>Jc.from(e,e=>e.panel)}),Uh=class{constructor(e,t){this.query=e,this.panel=t}},Wh=H.mark({class:`cm-searchMatch`}),Gh=H.mark({class:`cm-searchMatch cm-searchMatch-selected`}),Kh=Zr.fromClass(class{constructor(e){this.view=e,this.decorations=this.highlight(e.state.field(Hh))}update(e){let t=e.state.field(Hh);(t!=e.startState.field(Hh)||e.docChanged||e.selectionSet||e.viewportChanged)&&(this.decorations=this.highlight(t))}highlight({query:e,panel:t}){if(!t||!e.spec.valid)return H.none;let{view:n}=this,r=new Nt;for(let t=0,i=n.visibleRanges,a=i.length;t<a;t++){let{from:o,to:s}=i[t];for(;t<a-1&&s>i[t+1].from-500;)s=i[++t].to;e.highlight(n.state,o,s,(e,t)=>{let i=n.state.selection.ranges.some(n=>n.from==e&&n.to==t);r.add(e,t,i?Gh:Wh)})}return r.finish()}},{decorations:e=>e.decorations});function qh(e){return t=>{let n=t.state.field(Hh,!1);return n&&n.query.spec.valid?e(t,n):ig(t)}}var Jh=qh((e,{query:t})=>{let{to:n}=e.state.selection.main,r=t.nextMatch(e.state,n,n);if(!r)return!1;let i=P.single(r.from,r.to),a=e.state.facet(Dh);return e.dispatch({selection:i,effects:[dg(e,r),a.scrollToMatch(i.main,e)],userEvent:`select.search`}),rg(e),!0}),Yh=qh((e,{query:t})=>{let{state:n}=e,{from:r}=n.selection.main,i=t.prevMatch(n,r,r);if(!i)return!1;let a=P.single(i.from,i.to),o=e.state.facet(Dh);return e.dispatch({selection:a,effects:[dg(e,i),o.scrollToMatch(a.main,e)],userEvent:`select.search`}),rg(e),!0}),Xh=qh((e,{query:t})=>{let n=t.matchAll(e.state,1e3);return!n||!n.length?!1:(e.dispatch({selection:P.create(n.map(e=>P.range(e.from,e.to))),userEvent:`select.search.matches`}),!0)}),Zh=({state:e,dispatch:t})=>{let n=e.selection;if(n.ranges.length>1||n.main.empty)return!1;let{from:r,to:i}=n.main,a=[],o=0;for(let t=new ah(e.doc,e.sliceDoc(r,i));!t.next().done;){if(a.length>1e3)return!1;t.value.from==r&&(o=a.length),a.push(P.range(t.value.from,t.value.to))}return t(e.update({selection:P.create(a,o),userEvent:`select.search.matches`})),!0},Qh=qh((e,{query:t})=>{let{state:n}=e,{from:r,to:i}=n.selection.main;if(n.readOnly)return!1;let a=t.nextMatch(n,r,r);if(!a)return!1;let o=a,s=[],c,l,u=[];o.precise?o.from==r&&o.to==i&&(l=n.toText(t.getReplacement(o)),s.push({from:o.from,to:o.to,insert:l}),o=t.nextMatch(n,o.from,o.to),u.push(q.announce.of(n.phrase(`replaced match on line $`,n.doc.lineAt(r).number)+`.`))):o=t.nextMatch(n,o.from,o.to);let d=e.state.changes(s);return o&&(c=P.single(o.from,o.to).map(d),u.push(dg(e,o)),u.push(n.facet(Dh).scrollToMatch(c.main,e))),e.dispatch({changes:d,selection:c,effects:u,userEvent:`input.replace`}),!0}),$h=qh((e,{query:t})=>{if(e.state.readOnly)return!1;let n=[];for(let r of t.matchAll(e.state,1e9)){let{from:e,to:i,precise:a}=r;a&&n.push({from:e,to:i,insert:t.getReplacement(r)})}if(!n.length)return!1;let r=e.state.phrase(`replaced $ matches`,n.length)+`.`;return e.dispatch({changes:n,effects:q.announce.of(r),userEvent:`input.replace.all`}),!0});function eg(e){return e.state.facet(Dh).createPanel(e)}function tg(e,t){let n=e.selection.main,r=n.empty||n.to>n.from+100?``:e.sliceDoc(n.from,n.to);if(t&&!r)return t;let i=e.facet(Dh);return new Oh({search:t?.literal??i.literal?r:r.replace(/\n/g,`\\n`),caseSensitive:t?.caseSensitive??i.caseSensitive,literal:t?.literal??i.literal,regexp:t?.regexp??i.regexp,wholeWord:t?.wholeWord??i.wholeWord})}function ng(e){let t=Wc(e,eg);return t&&t.dom.querySelector(`[main-field]`)}function rg(e){let t=ng(e);t&&t==e.root.activeElement&&t.select()}var ig=e=>{let t=e.state.field(Hh,!1);if(t&&t.panel){let n=ng(e);if(n&&n!=e.root.activeElement){let r=tg(e.state,t.query.spec);r.valid&&e.dispatch({effects:Bh.of(r)}),n.focus(),n.select()}}else e.dispatch({effects:[Vh.of(!0),t?Bh.of(tg(e.state,t.query.spec)):I.appendConfig.of(pg)]});return!0},ag=e=>{let t=e.state.field(Hh,!1);if(!t||!t.panel)return!1;let n=Wc(e,eg);return n&&n.dom.contains(e.root.activeElement)&&e.focus(),e.dispatch({effects:Vh.of(!1)}),!0},og=[{key:`Mod-f`,run:ig,scope:`editor search-panel`},{key:`F3`,run:Jh,shift:Yh,scope:`editor search-panel`,preventDefault:!0},{key:`Mod-g`,run:Jh,shift:Yh,scope:`editor search-panel`,preventDefault:!0},{key:`Escape`,run:ag,scope:`editor search-panel`},{key:`Mod-Shift-l`,run:Zh},{key:`Mod-Alt-g`,run:mh},{key:`Mod-d`,run:Eh,preventDefault:!0}],sg=class{constructor(e){this.view=e;let t=this.query=e.state.field(Hh).query.spec;this.commit=this.commit.bind(this),this.searchField=B(`input`,{value:t.search,placeholder:cg(e,`Find`),"aria-label":cg(e,`Find`),class:`cm-textfield`,name:`search`,form:``,"main-field":`true`,onchange:this.commit,onkeyup:this.commit}),this.replaceField=B(`input`,{value:t.replace,placeholder:cg(e,`Replace`),"aria-label":cg(e,`Replace`),class:`cm-textfield`,name:`replace`,form:``,onchange:this.commit,onkeyup:this.commit}),this.caseField=B(`input`,{type:`checkbox`,name:`case`,form:``,checked:t.caseSensitive,onchange:this.commit}),this.reField=B(`input`,{type:`checkbox`,name:`re`,form:``,checked:t.regexp,onchange:this.commit}),this.wordField=B(`input`,{type:`checkbox`,name:`word`,form:``,checked:t.wholeWord,onchange:this.commit});function n(e,t,n){return B(`button`,{class:`cm-button`,name:e,onclick:t,type:`button`},n)}this.dom=B(`div`,{onkeydown:e=>this.keydown(e),class:`cm-search`},[this.searchField,n(`next`,()=>Jh(e),[cg(e,`next`)]),n(`prev`,()=>Yh(e),[cg(e,`previous`)]),n(`select`,()=>Xh(e),[cg(e,`all`)]),B(`label`,null,[this.caseField,cg(e,`match case`)]),B(`label`,null,[this.reField,cg(e,`regexp`)]),B(`label`,null,[this.wordField,cg(e,`by word`)]),...e.state.readOnly?[]:[B(`br`),this.replaceField,n(`replace`,()=>Qh(e),[cg(e,`replace`)]),n(`replaceAll`,()=>$h(e),[cg(e,`replace all`)])],B(`button`,{name:`close`,onclick:()=>ag(e),"aria-label":cg(e,`close`),type:`button`},[`×`])])}commit(){let e=new Oh({search:this.searchField.value,caseSensitive:this.caseField.checked,regexp:this.reField.checked,wholeWord:this.wordField.checked,replace:this.replaceField.value});e.eq(this.query)||(this.query=e,this.view.dispatch({effects:Bh.of(e)}))}keydown(e){ys(this.view,e,`search-panel`)?e.preventDefault():e.keyCode==13&&e.target==this.searchField?(e.preventDefault(),(e.shiftKey?Yh:Jh)(this.view)):e.keyCode==13&&e.target==this.replaceField&&(e.preventDefault(),Qh(this.view))}update(e){for(let t of e.transactions)for(let e of t.effects)e.is(Bh)&&!e.value.eq(this.query)&&this.setQuery(e.value)}setQuery(e){this.query=e,this.searchField.value=e.search,this.replaceField.value=e.replace,this.caseField.checked=e.caseSensitive,this.reField.checked=e.regexp,this.wordField.checked=e.wholeWord}mount(){this.searchField.select()}get pos(){return 80}get top(){return this.view.state.facet(Dh).top}};function cg(e,t){return e.state.phrase(t)}var lg=30,ug=/[\s\.,:;?!]/;function dg(e,{from:t,to:n}){let r=e.state.doc.lineAt(t),i=e.state.doc.lineAt(n).to,a=Math.max(r.from,t-lg),o=Math.min(i,n+lg),s=e.state.sliceDoc(a,o);if(a!=r.from){for(let e=0;e<lg;e++)if(!ug.test(s[e+1])&&ug.test(s[e])){s=s.slice(e);break}}if(o!=i){for(let e=s.length-1;e>s.length-lg;e--)if(!ug.test(s[e-1])&&ug.test(s[e])){s=s.slice(0,e);break}}return q.announce.of(`${e.state.phrase(`current match`)}. ${s} ${e.state.phrase(`on line`)} ${r.number}.`)}var fg=q.baseTheme({".cm-panel.cm-search":{padding:`2px 6px 4px`,position:`relative`,"& [name=close]":{position:`absolute`,top:`0`,right:`4px`,backgroundColor:`inherit`,border:`none`,font:`inherit`,padding:0,margin:0},"& input, & button, & label":{margin:`.2em .6em .2em 0`},"& input[type=checkbox]":{marginRight:`.2em`},"& label":{fontSize:`80%`,whiteSpace:`pre`}},"&light .cm-searchMatch":{backgroundColor:`#ffff0054`},"&dark .cm-searchMatch":{backgroundColor:`#00ffff8a`},"&light .cm-searchMatch-selected":{backgroundColor:`#ff6a0054`},"&dark .cm-searchMatch-selected":{backgroundColor:`#ff00ff8a`}}),pg=[Hh,Je.low(Kh),fg],mg=class{constructor(e,t,n,r){this.state=e,this.pos=t,this.explicit=n,this.view=r,this.abortListeners=[],this.abortOnDocChange=!1}tokenBefore(e){let t=Bu(this.state).resolveInner(this.pos,-1);for(;t&&e.indexOf(t.name)<0;)t=t.parent;return t?{from:t.from,to:this.pos,text:this.state.sliceDoc(t.from,this.pos),type:t.type}:null}matchBefore(e){let t=this.state.doc.lineAt(this.pos),n=Math.max(t.from,this.pos-250),r=t.text.slice(n-t.from,this.pos-t.from),i=r.search(bg(e,!1));return i<0?null:{from:n+i,to:this.pos,text:r.slice(i)}}get aborted(){return this.abortListeners==null}addEventListener(e,t,n){e==`abort`&&this.abortListeners&&(this.abortListeners.push(t),n&&n.onDocChange&&(this.abortOnDocChange=!0))}};function hg(e){let t=Object.keys(e).join(``),n=/\w/.test(t);return n&&(t=t.replace(/\w/g,``)),`[${n?`\\w`:``}${t.replace(/[^\w\s]/g,`\\$&`)}]`}function gg(e){let t=Object.create(null),n=Object.create(null);for(let{label:r}of e){t[r[0]]=!0;for(let e=1;e<r.length;e++)n[r[e]]=!0}let r=hg(t)+hg(n)+`*$`;return[RegExp(`^`+r),new RegExp(r)]}function _g(e){let t=e.map(e=>typeof e==`string`?{label:e}:e),[n,r]=t.every(e=>/^\w+$/.test(e.label))?[/\w*$/,/\w+$/]:gg(t);return e=>{let i=e.matchBefore(r);return i||e.explicit?{from:i?i.from:e.pos,options:t,validFor:n}:null}}var vg=class{constructor(e,t,n,r){this.completion=e,this.source=t,this.match=n,this.score=r}};function yg(e){return e.selection.main.from}function bg(e,t){let{source:n}=e,r=t&&n[0]!=`^`,i=n[n.length-1]!=`$`;return!r&&!i?e:RegExp(`${r?`^`:``}(?:${n})${i?`$`:``}`,e.flags??(e.ignoreCase?`i`:``))}var xg=lt.define();function Sg(e,t,n,r){let{main:i}=e.selection,a=n-i.from,o=r-i.from;return{...e.changeByRange(s=>{if(s!=i&&n!=r&&e.sliceDoc(s.from+a,s.from+o)!=e.sliceDoc(n,r))return{range:s};let c=e.toText(t);return{changes:{from:s.from+a,to:r==i.from?s.to:s.from+o,insert:c},range:P.cursor(s.from+a+c.length)}}),scrollIntoView:!0,userEvent:`input.complete`}}var Cg=new WeakMap;function wg(e){if(!Array.isArray(e))return e;let t=Cg.get(e);return t||Cg.set(e,t=_g(e)),t}var Tg=I.define(),Eg=I.define(),Dg=class{constructor(e){this.pattern=e,this.chars=[],this.folded=[],this.any=[],this.precise=[],this.byWord=[],this.score=0,this.matched=[];for(let t=0;t<e.length;){let n=M(e,t),r=Ee(n);this.chars.push(n);let i=e.slice(t,t+r),a=i.toUpperCase();this.folded.push(M(a==i?i.toLowerCase():a,0)),t+=r}this.astral=e.length!=this.chars.length}ret(e,t){return this.score=e,this.matched=t,this}match(e){if(this.pattern.length==0)return this.ret(-100,[]);if(e.length<this.pattern.length)return null;let{chars:t,folded:n,any:r,precise:i,byWord:a}=this;if(t.length==1){let r=M(e,0),i=Ee(r),a=i==e.length?0:-100;if(r!=t[0]){if(r==n[0])a+=-200;else return null}return this.ret(a,[0,i])}let o=e.indexOf(this.pattern);if(o==0)return this.ret(e.length==this.pattern.length?0:-100,[0,this.pattern.length]);let s=t.length,c=0;if(o<0){for(let i=0,a=Math.min(e.length,200);i<a&&c<s;){let a=M(e,i);(a==t[c]||a==n[c])&&(r[c++]=i),i+=Ee(a)}if(c<s)return null}let l=0,u=0,d=!1,f=0,p=-1,m=-1,h=/[a-z]/.test(e),g=!0;for(let r=0,c=Math.min(e.length,200),_=0;r<c&&u<s;){let c=M(e,r);o<0&&(l<s&&c==t[l]&&(i[l++]=r),f<s&&(c==t[f]||c==n[f]?(f==0&&(p=r),m=r+1,f++):f=0));let v,y=c<255?c>=48&&c<=57||c>=97&&c<=122?2:+(c>=65&&c<=90):(v=Te(c))==v.toLowerCase()?v==v.toUpperCase()?0:2:1;(!r||y==1&&h||_==0&&y!=0)&&(t[u]==c||n[u]==c&&(d=!0)?a[u++]=r:a.length&&(g=!1)),_=y,r+=Ee(c)}return u==s&&a[0]==0&&g?this.result(-100+(d?-200:0),a,e):f==s&&p==0?this.ret(-200-e.length+(m==e.length?0:-100),[0,m]):o>-1?this.ret(-700-e.length,[o,o+this.pattern.length]):f==s?this.ret(-900-e.length,[p,m]):u==s?this.result(-100+(d?-200:0)+-700+(g?0:-1100),a,e):t.length==2?null:this.result((r[0]?-700:0)-1300,r,e)}result(e,t,n){let r=[],i=0;for(let e of t){let t=e+(this.astral?Ee(M(n,e)):1);i&&r[i-1]==e?r[i-1]=t:(r[i++]=e,r[i++]=t)}return this.ret(e-n.length,r)}},Og=class{constructor(e){this.pattern=e,this.matched=[],this.score=0,this.folded=e.toLowerCase()}match(e){if(e.length<this.pattern.length)return null;let t=e.slice(0,this.pattern.length),n=t==this.pattern?0:t.toLowerCase()==this.folded?-200:null;return n==null?null:(this.matched=[0,t.length],this.score=n+(e.length==this.pattern.length?0:-100),this)}},kg=F.define({combine(e){return Tt(e,{activateOnTyping:!0,activateOnCompletion:()=>!1,activateOnTypingDelay:100,selectOnOpen:!0,override:null,closeOnBlur:!0,maxRenderedOptions:100,defaultKeymap:!0,tooltipClass:()=>``,optionClass:()=>``,aboveCursor:!1,icons:!0,addToOptions:[],positionInfo:jg,filterStrict:!1,compareCompletions:(e,t)=>(e.sortText||e.label).localeCompare(t.sortText||t.label),interactionDelay:75,updateSyncTime:100},{defaultKeymap:(e,t)=>e&&t,closeOnBlur:(e,t)=>e&&t,icons:(e,t)=>e&&t,tooltipClass:(e,t)=>n=>Ag(e(n),t(n)),optionClass:(e,t)=>n=>Ag(e(n),t(n)),addToOptions:(e,t)=>e.concat(t),filterStrict:(e,t)=>e||t})}});function Ag(e,t){return e?t?e+` `+t:e:t}function jg(e,t,n,r,i,a){let o=e.textDirection==U.RTL,s=o,c=!1,l=`top`,u,d,f=t.left-i.left,p=i.right-t.right,m=r.right-r.left,h=r.bottom-r.top;if(s&&f<Math.min(m,p)?s=!1:!s&&p<Math.min(m,f)&&(s=!0),m<=(s?f:p))u=Math.max(i.top,Math.min(n.top,i.bottom-h))-t.top,d=Math.min(400,s?f:p);else{c=!0,d=Math.min(400,(o?t.right:i.right-t.left)-30);let e=i.bottom-t.bottom;e>=h||e>t.top?u=n.bottom-t.top:(l=`bottom`,u=t.bottom-n.top)}let g=(t.bottom-t.top)/a.offsetHeight,_=(t.right-t.left)/a.offsetWidth;return{style:`${l}: ${u/g}px; max-width: ${d/_}px`,class:`cm-completionInfo-`+(c?o?`left-narrow`:`right-narrow`:s?`left`:`right`)}}var Mg=I.define();function Ng(e){let t=e.addToOptions.slice();return e.icons&&t.push({render(e){let t=document.createElement(`div`);return t.classList.add(`cm-completionIcon`),e.type&&t.classList.add(...e.type.split(/\s+/g).map(e=>`cm-completionIcon-`+e)),t.setAttribute(`aria-hidden`,`true`),t},position:20}),t.push({render(e,t,n,r){let i=document.createElement(`span`);i.className=`cm-completionLabel`;let a=e.displayLabel||e.label,o=0;for(let e=0;e<r.length;){let t=r[e++],n=r[e++];t>o&&i.appendChild(document.createTextNode(a.slice(o,t)));let s=i.appendChild(document.createElement(`span`));s.appendChild(document.createTextNode(a.slice(t,n))),s.className=`cm-completionMatchedText`,o=n}return o<a.length&&i.appendChild(document.createTextNode(a.slice(o))),i},position:50},{render(e){if(!e.detail)return null;let t=document.createElement(`span`);return t.className=`cm-completionDetail`,t.textContent=e.detail,t},position:80}),t.sort((e,t)=>e.position-t.position).map(e=>e.render)}function Pg(e,t,n){if(e<=n)return{from:0,to:e};if(t<0&&(t=0),t<=e>>1){let e=Math.floor(t/n);return{from:e*n,to:(e+1)*n}}let r=Math.ceil((e-t)/n);return{from:e-r*n,to:e-(r-1)*n}}var Fg=class{constructor(e,t,n){this.view=e,this.stateField=t,this.applyCompletion=n,this.info=null,this.infoDestroy=null,this.placeInfoReq={read:()=>this.measureInfo(),write:e=>this.placeInfo(e),key:this},this.space=null,this.currentClass=``;let r=e.state.field(t),{options:i,selected:a}=r.open,o=e.state.facet(kg);this.optionContent=Ng(o),this.optionClass=o.optionClass,this.tooltipClass=o.tooltipClass,this.range=Pg(i.length,a,o.maxRenderedOptions),this.dom=document.createElement(`div`),this.dom.className=`cm-tooltip-autocomplete`,this.updateTooltipClass(e.state),this.dom.addEventListener(`mousedown`,n=>{let{options:r}=e.state.field(t).open;for(let t=n.target,i;t&&t!=this.dom;t=t.parentNode)if(t.nodeName==`LI`&&(i=/-(\d+)$/.exec(t.id))&&+i[1]<r.length){this.applyCompletion(e,r[+i[1]]),n.preventDefault();return}if(n.target==this.list){let t=this.list.classList.contains(`cm-completionListIncompleteTop`)&&n.clientY<this.list.firstChild.getBoundingClientRect().top?this.range.from-1:this.list.classList.contains(`cm-completionListIncompleteBottom`)&&n.clientY>this.list.lastChild.getBoundingClientRect().bottom?this.range.to:null;t!=null&&(e.dispatch({effects:Mg.of(t)}),n.preventDefault())}}),this.dom.addEventListener(`focusout`,t=>{let n=e.state.field(this.stateField,!1);n&&n.tooltip&&e.state.facet(kg).closeOnBlur&&t.relatedTarget!=e.contentDOM&&e.dispatch({effects:Eg.of(null)})}),this.showOptions(i,r.id)}mount(){this.updateSel()}showOptions(e,t){this.list&&this.list.remove(),this.list=this.dom.appendChild(this.createListBox(e,t,this.range)),this.list.addEventListener(`scroll`,()=>{this.info&&this.view.requestMeasure(this.placeInfoReq)})}update(e){let t=e.state.field(this.stateField),n=e.startState.field(this.stateField);if(this.updateTooltipClass(e.state),t!=n){let{options:r,selected:i,disabled:a}=t.open;n.open&&n.open.options==r||(this.range=Pg(r.length,i,e.state.facet(kg).maxRenderedOptions),this.showOptions(r,t.id)),this.updateSel(),a!=n.open?.disabled&&this.dom.classList.toggle(`cm-tooltip-autocomplete-disabled`,!!a)}}updateTooltipClass(e){let t=this.tooltipClass(e);if(t!=this.currentClass){for(let e of this.currentClass.split(` `))e&&this.dom.classList.remove(e);for(let e of t.split(` `))e&&this.dom.classList.add(e);this.currentClass=t}}positioned(e){this.space=e,this.info&&this.view.requestMeasure(this.placeInfoReq)}updateSel(){let e=this.view.state.field(this.stateField),t=e.open;(t.selected>-1&&t.selected<this.range.from||t.selected>=this.range.to)&&(this.range=Pg(t.options.length,t.selected,this.view.state.facet(kg).maxRenderedOptions),this.showOptions(t.options,e.id));let n=this.updateSelectedOption(t.selected);if(n){this.destroyInfo();let{completion:r}=t.options[t.selected],{info:i}=r;if(!i)return;let a=typeof i==`string`?document.createTextNode(i):i(r);if(!a)return;`then`in a?a.then(t=>{t&&this.view.state.field(this.stateField,!1)==e&&this.addInfoPane(t,r)}).catch(e=>qr(this.view.state,e,`completion info`)):(this.addInfoPane(a,r),n.setAttribute(`aria-describedby`,this.info.id))}}addInfoPane(e,t){this.destroyInfo();let n=this.info=document.createElement(`div`);if(n.className=`cm-tooltip cm-completionInfo`,n.id=`cm-completionInfo-`+Math.floor(Math.random()*65535).toString(16),e.nodeType!=null)n.appendChild(e),this.infoDestroy=null;else{let{dom:t,destroy:r}=e;n.appendChild(t),this.infoDestroy=r||null}this.dom.appendChild(n),this.view.requestMeasure(this.placeInfoReq)}updateSelectedOption(e){let t=null;for(let n=this.list.firstChild,r=this.range.from;n;n=n.nextSibling,r++)n.nodeName!=`LI`||!n.id?r--:r==e?n.hasAttribute(`aria-selected`)||(n.setAttribute(`aria-selected`,`true`),t=n):n.hasAttribute(`aria-selected`)&&(n.removeAttribute(`aria-selected`),n.removeAttribute(`aria-describedby`));return t&&Lg(this.list,t),t}measureInfo(){let e=this.dom.querySelector(`[aria-selected]`);if(!e||!this.info)return null;let t=this.dom.getBoundingClientRect(),n=this.info.getBoundingClientRect(),r=e.getBoundingClientRect(),i=this.space;if(!i){let e=this.dom.ownerDocument.documentElement;i={left:0,top:0,right:e.clientWidth,bottom:e.clientHeight}}return r.top>Math.min(i.bottom,t.bottom)-10||r.bottom<Math.max(i.top,t.top)+10?null:this.view.state.facet(kg).positionInfo(this.view,t,r,n,i,this.dom)}placeInfo(e){this.info&&(e?(e.style&&(this.info.style.cssText=e.style),this.info.className=`cm-tooltip cm-completionInfo `+(e.class||``)):this.info.style.cssText=`top: -1e6px`)}createListBox(e,t,n){let r=document.createElement(`ul`);r.id=t,r.setAttribute(`role`,`listbox`),r.setAttribute(`aria-expanded`,`true`),r.setAttribute(`aria-label`,this.view.state.phrase(`Completions`)),r.addEventListener(`mousedown`,e=>{e.target==r&&e.preventDefault()});let i=null;for(let a=n.from;a<n.to;a++){let{completion:o,match:s}=e[a],{section:c}=o;if(c){let e=typeof c==`string`?c:c.name;if(e!=i&&(a>n.from||n.from==0)){if(i=e,typeof c!=`string`&&c.header)r.appendChild(c.header(c));else{let t=r.appendChild(document.createElement(`completion-section`));t.textContent=e}}}let l=r.appendChild(document.createElement(`li`));l.id=t+`-`+a,l.setAttribute(`role`,`option`);let u=this.optionClass(o);u&&(l.className=u);for(let e of this.optionContent){let t=e(o,this.view.state,this.view,s);t&&l.appendChild(t)}}return n.from&&r.classList.add(`cm-completionListIncompleteTop`),n.to<e.length&&r.classList.add(`cm-completionListIncompleteBottom`),r}destroyInfo(){this.info&&=(this.infoDestroy&&this.infoDestroy(),this.info.remove(),null)}destroy(){this.destroyInfo()}};function Ig(e,t){return n=>new Fg(n,e,t)}function Lg(e,t){let n=e.getBoundingClientRect(),r=t.getBoundingClientRect(),i=n.height/e.offsetHeight;r.top<n.top?e.scrollTop-=(n.top-r.top)/i:r.bottom>n.bottom&&(e.scrollTop+=(r.bottom-n.bottom)/i)}function Rg(e){return(e.boost||0)*100+(e.apply?10:0)+(e.info?5:0)+ +!!e.type}function zg(e,t){let n=[],r=null,i=null,a=e=>{n.push(e);let{section:t}=e.completion;if(t){r||=[];let e=typeof t==`string`?t:t.name;r.some(t=>t.name==e)||r.push(typeof t==`string`?{name:e}:t)}},o=t.facet(kg);for(let r of e)if(r.hasResult()){let e=r.result.getMatch;if(r.result.filter===!1)for(let t of r.result.options)a(new vg(t,r.source,e?e(t):[],1e9-n.length));else{let n=t.sliceDoc(r.from,r.to),s,c=o.filterStrict?new Og(n):new Dg(n);for(let t of r.result.options)if(s=c.match(t.label)){let n=t.displayLabel?e?e(t,s.matched):[]:s.matched,o=s.score+(t.boost||0);if(a(new vg(t,r.source,n,o)),typeof t.section==`object`&&t.section.rank===`dynamic`){let{name:e}=t.section;i||=Object.create(null),i[e]=Math.max(o,i[e]||-1e9)}}}}if(r){let e=Object.create(null),t=0,a=(e,t)=>(e.rank===`dynamic`&&t.rank===`dynamic`?i[t.name]-i[e.name]:0)||(typeof e.rank==`number`?e.rank:1e9)-(typeof t.rank==`number`?t.rank:1e9)||(e.name<t.name?-1:1);for(let n of r.sort(a))t-=1e5,e[n.name]=t;for(let t of n){let{section:n}=t.completion;n&&(t.score+=e[typeof n==`string`?n:n.name])}}let s=[],c=null,l=o.compareCompletions;for(let e of n.sort((e,t)=>t.score-e.score||l(e.completion,t.completion))){let t=e.completion;!c||c.label!=t.label||c.detail!=t.detail||c.type!=null&&t.type!=null&&c.type!=t.type||c.apply!=t.apply||c.boost!=t.boost?s.push(e):Rg(e.completion)>Rg(c)&&(s[s.length-1]=e),c=e.completion}return s}var Bg=class e{constructor(e,t,n,r,i,a){this.options=e,this.attrs=t,this.tooltip=n,this.timestamp=r,this.selected=i,this.disabled=a}setSelected(t,n){return t==this.selected||t>=this.options.length?this:new e(this.options,Gg(n,t),this.tooltip,this.timestamp,t,this.disabled)}static build(t,n,r,i,a,o){if(i&&!o&&t.some(e=>e.isPending))return i.setDisabled();let s=zg(t,n);if(!s.length)return i&&t.some(e=>e.isPending)?i.setDisabled():null;let c=n.facet(kg).selectOnOpen?0:-1;if(i&&i.selected!=c&&i.selected!=-1){let e=i.options[i.selected].completion;for(let t=0;t<s.length;t++)if(s[t].completion==e){c=t;break}}return new e(s,Gg(r,c),{pos:t.reduce((e,t)=>t.hasResult()?Math.min(e,t.from):e,1e8),create:e_,above:a.aboveCursor},i?i.timestamp:Date.now(),c,!1)}map(t){return new e(this.options,this.attrs,{...this.tooltip,pos:t.mapPos(this.tooltip.pos)},this.timestamp,this.selected,this.disabled)}setDisabled(){return new e(this.options,this.attrs,this.tooltip,this.timestamp,this.selected,!0)}},Vg=class e{constructor(e,t,n){this.active=e,this.id=t,this.open=n}static start(){return new e(Kg,`cm-ac-`+Math.floor(Math.random()*2e6).toString(36),null)}update(t){let{state:n}=t,r=n.facet(kg),i=(r.override||n.languageDataAt(`autocomplete`,yg(n)).map(wg)).map(e=>(this.active.find(t=>t.source==e)||new Jg(e,+!!this.active.some(e=>e.state!=0))).update(t,r));i.length==this.active.length&&i.every((e,t)=>e==this.active[t])&&(i=this.active);let a=this.open,o=t.effects.some(e=>e.is(Zg));a&&t.docChanged&&(a=a.map(t.changes)),t.selection||i.some(e=>e.hasResult()&&t.changes.touchesRange(e.from,e.to))||!Hg(i,this.active)||o?a=Bg.build(i,n,this.id,a,r,o):a&&a.disabled&&!i.some(e=>e.isPending)&&(a=null),!a&&i.every(e=>!e.isPending)&&i.some(e=>e.hasResult())&&(i=i.map(e=>e.hasResult()?new Jg(e.source,0):e));for(let e of t.effects)e.is(Mg)&&(a&&=a.setSelected(e.value,this.id));return i==this.active&&a==this.open?this:new e(i,this.id,a)}get tooltip(){return this.open?this.open.tooltip:null}get attrs(){return this.open?this.open.attrs:this.active.length?Ug:Wg}};function Hg(e,t){if(e==t)return!0;for(let n=0,r=0;;){for(;n<e.length&&!e[n].hasResult();)n++;for(;r<t.length&&!t[r].hasResult();)r++;let i=n==e.length,a=r==t.length;if(i||a)return i==a;if(e[n++].result!=t[r++].result)return!1}}var Ug={"aria-autocomplete":`list`},Wg={};function Gg(e,t){let n={"aria-autocomplete":`list`,"aria-haspopup":`listbox`,"aria-controls":e};return t>-1&&(n[`aria-activedescendant`]=e+`-`+t),n}var Kg=[];function qg(e,t){if(e.isUserEvent(`input.complete`)){let n=e.annotation(xg);if(n&&t.activateOnCompletion(n))return 12}let n=e.isUserEvent(`input.type`);return n&&t.activateOnTyping?5:n?1:e.isUserEvent(`delete.backward`)?2:e.selection?8:e.docChanged?16:0}var Jg=class e{constructor(e,t,n=!1){this.source=e,this.state=t,this.explicit=n}hasResult(){return!1}get isPending(){return this.state==1}update(t,n){let r=qg(t,n),i=this;(r&8||r&16&&this.touches(t))&&(i=new e(i.source,0)),r&4&&i.state==0&&(i=new e(this.source,1)),i=i.updateFor(t,r);for(let n of t.effects)if(n.is(Tg))i=new e(i.source,1,n.value);else if(n.is(Eg))i=new e(i.source,0);else if(n.is(Zg))for(let e of n.value)e.source==i.source&&(i=e);return i}updateFor(e,t){return this.map(e.changes)}map(e){return this}touches(e){return e.changes.touchesRange(yg(e.state))}},Yg=class e extends Jg{constructor(e,t,n,r,i,a){super(e,3,t),this.limit=n,this.result=r,this.from=i,this.to=a}hasResult(){return!0}updateFor(t,n){if(!(n&3))return this.map(t.changes);let r=this.result;r.map&&!t.changes.empty&&(r=r.map(r,t.changes));let i=t.changes.mapPos(this.from),a=t.changes.mapPos(this.to,1),o=yg(t.state);if(o>a||!r||n&2&&(yg(t.startState)==this.from||o<this.limit))return new Jg(this.source,n&4?1:0);let s=t.changes.mapPos(this.limit);return Xg(r.validFor,t.state,i,a)?new e(this.source,this.explicit,s,r,i,a):r.update&&(r=r.update(r,i,a,new mg(t.state,o,!1)))?new e(this.source,this.explicit,s,r,r.from,r.to??yg(t.state)):new Jg(this.source,1,this.explicit)}map(t){if(t.empty)return this;let n=this.result.map?this.result.map(this.result,t):this.result;return n?new e(this.source,this.explicit,t.mapPos(this.limit),n,t.mapPos(this.from),t.mapPos(this.to,1)):new Jg(this.source,0)}touches(e){return e.changes.touchesRange(this.from,this.to)}};function Xg(e,t,n,r){if(!e)return!1;let i=t.sliceDoc(n,r);return typeof e==`function`?e(i,n,r,t):bg(e,!0).test(i)}var Zg=I.define({map(e,t){return e.map(e=>e.map(t))}}),Qg=Ge.define({create(){return Vg.start()},update(e,t){return e.update(t)},provide:e=>[Ac.from(e,e=>e.tooltip),q.contentAttributes.from(e,e=>e.attrs)]});function $g(e,t){let n=t.completion.apply||t.completion.label,r=e.state.field(Qg).active.find(e=>e.source==t.source);return r instanceof Yg&&(typeof n==`string`?e.dispatch({...Sg(e.state,n,r.from,r.to),annotations:xg.of(t.completion)}):n(e,t.completion,r.from,r.to),!0)}var e_=Ig(Qg,$g);function t_(e,t=`option`){return n=>{let r=n.state.field(Qg,!1);if(!r||!r.open||r.open.disabled||Date.now()-r.open.timestamp<n.state.facet(kg).interactionDelay)return!1;let i=1,a;t==`page`&&(a=Vc(n,r.open.tooltip))&&(i=Math.max(2,Math.floor(a.dom.offsetHeight/a.dom.querySelector(`li`).offsetHeight)-1));let{length:o}=r.open.options,s=r.open.selected>-1?r.open.selected+i*(e?1:-1):e?0:o-1;return s<0?s=t==`page`?0:o-1:s>=o&&(s=t==`page`?o-1:0),n.dispatch({effects:Mg.of(s)}),!0}}var n_=e=>{let t=e.state.field(Qg,!1);return e.state.readOnly||!t||!t.open||t.open.selected<0||t.open.disabled||Date.now()-t.open.timestamp<e.state.facet(kg).interactionDelay?!1:$g(e,t.open.options[t.open.selected])},r_=e=>e.state.field(Qg,!1)?(e.dispatch({effects:Tg.of(!0)}),!0):!1,i_=e=>{let t=e.state.field(Qg,!1);return!t||!t.active.some(e=>e.state!=0)?!1:(e.dispatch({effects:Eg.of(null)}),!0)},a_=class{constructor(e,t){this.active=e,this.context=t,this.time=Date.now(),this.updates=[],this.done=void 0}},o_=50,s_=1e3,c_=Zr.fromClass(class{constructor(e){this.view=e,this.debounceUpdate=-1,this.running=[],this.debounceAccept=-1,this.pendingStart=!1,this.composing=0;for(let t of e.state.field(Qg).active)t.isPending&&this.startQuery(t)}update(e){let t=e.state.field(Qg),n=e.state.facet(kg);if(!e.selectionSet&&!e.docChanged&&e.startState.field(Qg)==t)return;let r=e.transactions.some(e=>{let t=qg(e,n);return t&8||(e.selection||e.docChanged)&&!(t&3)});for(let t=0;t<this.running.length;t++){let n=this.running[t];if(r||n.context.abortOnDocChange&&e.docChanged||n.updates.length+e.transactions.length>o_&&Date.now()-n.time>s_){for(let e of n.context.abortListeners)try{e()}catch(e){qr(this.view.state,e)}n.context.abortListeners=null,this.running.splice(t--,1)}else n.updates.push(...e.transactions)}this.debounceUpdate>-1&&clearTimeout(this.debounceUpdate),e.transactions.some(e=>e.effects.some(e=>e.is(Tg)))&&(this.pendingStart=!0);let i=this.pendingStart?50:n.activateOnTypingDelay;if(this.debounceUpdate=t.active.some(e=>e.isPending&&!this.running.some(t=>t.active.source==e.source))?setTimeout(()=>this.startUpdate(),i):-1,this.composing!=0)for(let t of e.transactions)t.isUserEvent(`input.type`)?this.composing=2:this.composing==2&&t.selection&&(this.composing=3)}startUpdate(){this.debounceUpdate=-1,this.pendingStart=!1;let{state:e}=this.view,t=e.field(Qg);for(let e of t.active)e.isPending&&!this.running.some(t=>t.active.source==e.source)&&this.startQuery(e);this.running.length&&t.open&&t.open.disabled&&(this.debounceAccept=setTimeout(()=>this.accept(),this.view.state.facet(kg).updateSyncTime))}startQuery(e){let{state:t}=this.view,n=new mg(t,yg(t),e.explicit,this.view),r=new a_(e,n);this.running.push(r),Promise.resolve(e.source(n)).then(e=>{r.context.aborted||(r.done=e||null,this.scheduleAccept())},e=>{this.view.dispatch({effects:Eg.of(null)}),qr(this.view.state,e)})}scheduleAccept(){this.running.every(e=>e.done!==void 0)?this.accept():this.debounceAccept<0&&(this.debounceAccept=setTimeout(()=>this.accept(),this.view.state.facet(kg).updateSyncTime))}accept(){this.debounceAccept>-1&&clearTimeout(this.debounceAccept),this.debounceAccept=-1;let e=[],t=this.view.state.facet(kg),n=this.view.state.field(Qg);for(let r=0;r<this.running.length;r++){let i=this.running[r];if(i.done===void 0)continue;if(this.running.splice(r--,1),i.done){let n=yg(i.updates.length?i.updates[0].startState:this.view.state),r=Math.min(n,i.done.from+ +!i.active.explicit),a=new Yg(i.active.source,i.active.explicit,r,i.done,i.done.from,i.done.to??n);for(let e of i.updates)a=a.update(e,t);if(a.hasResult()){e.push(a);continue}}let a=n.active.find(e=>e.source==i.active.source);if(a&&a.isPending){if(i.done==null){let n=new Jg(i.active.source,0);for(let e of i.updates)n=n.update(e,t);n.isPending||e.push(n)}else this.startQuery(a)}}(e.length||n.open&&n.open.disabled)&&this.view.dispatch({effects:Zg.of(e)})}},{eventHandlers:{blur(e){let t=this.view.state.field(Qg,!1);if(t&&t.tooltip&&this.view.state.facet(kg).closeOnBlur){let n=t.open&&Vc(this.view,t.open.tooltip);n&&n.dom.contains(e.relatedTarget)||setTimeout(()=>this.view.dispatch({effects:Eg.of(null)}),10)}},compositionstart(){this.composing=1},compositionend(){this.composing==3&&setTimeout(()=>this.view.dispatch({effects:Tg.of(!1)}),20),this.composing=0}}}),l_=typeof navigator==`object`&&/Win/.test(navigator.platform),u_=Je.highest(q.domEventHandlers({keydown(e,t){let n=t.state.field(Qg,!1);if(!n||!n.open||n.open.disabled||n.open.selected<0||e.key.length>1||e.ctrlKey&&!(l_&&e.altKey)||e.metaKey)return!1;let r=n.open.options[n.open.selected],i=n.active.find(e=>e.source==r.source),a=r.completion.commitCharacters||i.result.commitCharacters;return a&&a.indexOf(e.key)>-1&&$g(t,r),!1}})),d_=q.baseTheme({".cm-tooltip.cm-tooltip-autocomplete":{"& > ul":{fontFamily:`monospace`,whiteSpace:`nowrap`,overflow:`hidden auto`,maxWidth_fallback:`700px`,maxWidth:`min(700px, 95vw)`,minWidth:`250px`,maxHeight:`10em`,height:`100%`,listStyle:`none`,margin:0,padding:0,"& > li, & > completion-section":{padding:`1px 3px`,lineHeight:1.2},"& > li":{overflowX:`hidden`,textOverflow:`ellipsis`,cursor:`pointer`},"& > completion-section":{display:`list-item`,borderBottom:`1px solid silver`,paddingLeft:`0.5em`,opacity:.7}}},"&light .cm-tooltip-autocomplete ul li[aria-selected]":{background:`#17c`,color:`white`},"&light .cm-tooltip-autocomplete-disabled ul li[aria-selected]":{background:`#777`},"&dark .cm-tooltip-autocomplete ul li[aria-selected]":{background:`#347`,color:`white`},"&dark .cm-tooltip-autocomplete-disabled ul li[aria-selected]":{background:`#444`},".cm-completionListIncompleteTop:before, .cm-completionListIncompleteBottom:after":{content:`"···"`,opacity:.5,display:`block`,textAlign:`center`,cursor:`pointer`},".cm-tooltip.cm-completionInfo":{position:`absolute`,padding:`3px 9px`,width:`max-content`,maxWidth:`400px`,boxSizing:`border-box`,whiteSpace:`pre-line`},".cm-completionInfo.cm-completionInfo-left":{right:`100%`},".cm-completionInfo.cm-completionInfo-right":{left:`100%`},".cm-completionInfo.cm-completionInfo-left-narrow":{right:`30px`},".cm-completionInfo.cm-completionInfo-right-narrow":{left:`30px`},"&light .cm-snippetField":{backgroundColor:`#00000022`},"&dark .cm-snippetField":{backgroundColor:`#ffffff22`},".cm-snippetFieldPosition":{verticalAlign:`text-top`,width:0,height:`1.15em`,display:`inline-block`,margin:`0 -0.7px -.7em`,borderLeft:`1.4px dotted #888`},".cm-completionMatchedText":{textDecoration:`underline`},".cm-completionDetail":{marginLeft:`0.5em`,fontStyle:`italic`},".cm-completionIcon":{fontSize:`90%`,width:`.8em`,display:`inline-block`,textAlign:`center`,paddingRight:`.6em`,opacity:`0.6`,boxSizing:`content-box`},".cm-completionIcon-function, .cm-completionIcon-method":{"&:after":{content:`'ƒ'`}},".cm-completionIcon-class":{"&:after":{content:`'○'`}},".cm-completionIcon-interface":{"&:after":{content:`'◌'`}},".cm-completionIcon-variable":{"&:after":{content:`'𝑥'`}},".cm-completionIcon-constant":{"&:after":{content:`'𝐶'`}},".cm-completionIcon-type":{"&:after":{content:`'𝑡'`}},".cm-completionIcon-enum":{"&:after":{content:`'∪'`}},".cm-completionIcon-property":{"&:after":{content:`'□'`}},".cm-completionIcon-keyword":{"&:after":{content:`'🔑︎'`}},".cm-completionIcon-namespace":{"&:after":{content:`'▢'`}},".cm-completionIcon-text":{"&:after":{content:`'abc'`,fontSize:`50%`,verticalAlign:`middle`}}}),f_={brackets:[`(`,`[`,`{`,`'`,`"`],before:`)]}:;>`,stringPrefixes:[]},p_=I.define({map(e,t){return t.mapPos(e,-1,N.TrackAfter)??void 0}}),m_=new class extends Et{};m_.startSide=1,m_.endSide=-1;var h_=Ge.define({create(){return z.empty},update(e,t){if(e=e.map(t.changes),t.selection){let n=t.state.doc.lineAt(t.selection.main.head);e=e.update({filter:e=>e>=n.from&&e<=n.to})}for(let n of t.effects)n.is(p_)&&(e=e.update({add:[m_.range(n.value,n.value+1)]}));return e}});function g_(){return[x_,h_]}var __=`()[]{}<>«»»«［］｛｝`;function v_(e){for(let t=0;t<16;t+=2)if(__.charCodeAt(t)==e)return __.charAt(t+1);return Te(e<128?e:e+1)}function y_(e,t){return e.languageDataAt(`closeBrackets`,t)[0]||f_}var b_=typeof navigator==`object`&&/Android\b/.test(navigator.userAgent),x_=q.inputHandler.of((e,t,n,r)=>{if((b_?e.composing:e.compositionStarted)||e.state.readOnly)return!1;let i=e.state.selection.main;if(r.length>2||r.length==2&&Ee(M(r,0))==1||t!=i.from||n!=i.to)return!1;let a=C_(e.state,r);return a?(e.dispatch(a),!0):!1}),S_=[{key:`Backspace`,run:({state:e,dispatch:t})=>{if(e.readOnly)return!1;let n=y_(e,e.selection.main.head).brackets||f_.brackets,r=null,i=e.changeByRange(t=>{if(t.empty){let r=E_(e.doc,t.head);for(let i of n)if(i==r&&T_(e.doc,t.head)==v_(M(i,0)))return{changes:{from:t.head-i.length,to:t.head+i.length},range:P.cursor(t.head-i.length)}}return{range:r=t}});return r||t(e.update(i,{scrollIntoView:!0,userEvent:`delete.backward`})),!r}}];function C_(e,t){let n=y_(e,e.selection.main.head),r=n.brackets||f_.brackets;for(let i of r){let a=v_(M(i,0));if(t==i)return a==i?k_(e,i,r.indexOf(i+i+i)>-1,n):D_(e,i,a,n.before||f_.before);if(t==a&&w_(e,e.selection.main.from))return O_(e,i,a)}return null}function w_(e,t){let n=!1;return e.field(h_).between(0,e.doc.length,e=>{e==t&&(n=!0)}),n}function T_(e,t){let n=e.sliceString(t,t+2);return n.slice(0,Ee(M(n,0)))}function E_(e,t){let n=e.sliceString(t-2,t);return Ee(M(n,0))==n.length?n:n.slice(1)}function D_(e,t,n,r){let i=null,a=e.changeByRange(a=>{if(!a.empty)return{changes:[{insert:t,from:a.from},{insert:n,from:a.to}],effects:p_.of(a.to+t.length),range:P.range(a.anchor+t.length,a.head+t.length)};let o=T_(e.doc,a.head);return!o||/\s/.test(o)||r.indexOf(o)>-1?{changes:{insert:t+n,from:a.head},effects:p_.of(a.head+t.length),range:P.cursor(a.head+t.length)}:{range:i=a}});return i?null:e.update(a,{scrollIntoView:!0,userEvent:`input.type`})}function O_(e,t,n){let r=null,i=e.changeByRange(t=>t.empty&&T_(e.doc,t.head)==n?{changes:{from:t.head,to:t.head+n.length,insert:n},range:P.cursor(t.head+n.length)}:r={range:t});return r?null:e.update(i,{scrollIntoView:!0,userEvent:`input.type`})}function k_(e,t,n,r){let i=r.stringPrefixes||f_.stringPrefixes,a=null,o=e.changeByRange(r=>{if(!r.empty)return{changes:[{insert:t,from:r.from},{insert:t,from:r.to}],effects:p_.of(r.to+t.length),range:P.range(r.anchor+t.length,r.head+t.length)};let o=r.head,s=T_(e.doc,o),c;if(s==t){if(A_(e,o))return{changes:{insert:t+t,from:o},effects:p_.of(o+t.length),range:P.cursor(o+t.length)};if(w_(e,o)){let r=n&&e.sliceDoc(o,o+t.length*3)==t+t+t?t+t+t:t;return{changes:{from:o,to:o+r.length,insert:r},range:P.cursor(o+r.length)}}}else if(n&&e.sliceDoc(o-2*t.length,o)==t+t&&(c=M_(e,o-2*t.length,i))>-1&&A_(e,c))return{changes:{insert:t+t+t+t,from:o},effects:p_.of(o+t.length),range:P.cursor(o+t.length)};else if(e.charCategorizer(o)(s)!=L.Word&&M_(e,o,i)>-1&&!j_(e,o,t,i))return{changes:{insert:t+t,from:o},effects:p_.of(o+t.length),range:P.cursor(o+t.length)};return{range:a=r}});return a?null:e.update(o,{scrollIntoView:!0,userEvent:`input.type`})}function A_(e,t){let n=Bu(e).resolveInner(t+1);return n.parent&&n.from==t}function j_(e,t,n,r){let i=Bu(e).resolveInner(t,-1),a=r.reduce((e,t)=>Math.max(e,t.length),0);for(let o=0;o<5;o++){let o=e.sliceDoc(i.from,Math.min(i.to,i.from+n.length+a)),s=o.indexOf(n);if(!s||s>-1&&r.indexOf(o.slice(0,s))>-1){let t=i.firstChild;for(;t&&t.from==i.from&&t.to-t.from>n.length+s;){if(e.sliceDoc(t.to-n.length,t.to)==n)return!1;t=t.firstChild}return!0}let c=i.to==t&&i.parent;if(!c)break;i=c}return!1}function M_(e,t,n){let r=e.charCategorizer(t);if(r(e.sliceDoc(t-1,t))!=L.Word)return t;for(let i of n){let n=t-i.length;if(e.sliceDoc(n,t)==i&&r(e.sliceDoc(n-1,n))!=L.Word)return n}return-1}function N_(e={}){return[u_,Qg,kg.of(e),c_,F_,d_]}var P_=[{key:`Ctrl-Space`,run:r_},{mac:"Alt-`",run:r_},{mac:`Alt-i`,run:r_},{key:`Escape`,run:i_},{key:`ArrowDown`,run:t_(!0)},{key:`ArrowUp`,run:t_(!1)},{key:`PageDown`,run:t_(!0,`page`)},{key:`PageUp`,run:t_(!1,`page`)},{key:`Enter`,run:n_}],F_=Je.highest(gs.computeN([kg],e=>e.facet(kg).defaultKeymap?[P_]:[])),I_=class{constructor(e,t,n){this.from=e,this.to=t,this.diagnostic=n}},L_=class e{constructor(e,t,n){this.diagnostics=e,this.panel=t,this.selected=n}static init(t,n,r){let i=r.facet(e1).markerFilter;i&&(t=i(t,r));let a=t.slice().sort((e,t)=>e.from-t.from||e.to-t.to),o=new Nt,s=[],c=0,l=r.doc.iter(),u=0,d=r.doc.length;for(let e=0;;){let t=e==a.length?null:a[e];if(!t&&!s.length)break;let n,r;if(s.length)n=c,r=s.reduce((e,t)=>Math.min(e,t.to),t&&t.from>n?t.from:1e8);else{if(n=t.from,n>d)break;r=t.to,s.push(t),e++}for(;e<a.length;){let t=a[e];if(t.from==n&&(t.to>t.from||t.to==n))s.push(t),e++,r=Math.min(t.to,r);else{r=Math.min(t.from,r);break}}r=Math.min(r,d);let i=!1;if(s.some(e=>e.from==n&&(e.to==r||r==d))&&(i=n==r,!i&&r-n<10)){let e=n-(u+l.value.length);e>0&&(l.next(e),u=n);for(let e=n;;){if(e>=r){i=!0;break}if(!l.lineBreak&&u+l.value.length>e)break;e=u+l.value.length,u+=l.value.length,l.next()}}let f=f1(s);if(i)o.add(n,n,H.widget({widget:new a1(f),diagnostics:s.slice()}));else{let e=s.reduce((e,t)=>t.markClass?e+` `+t.markClass:e,``);o.add(n,r,H.mark({class:`cm-lintRange cm-lintRange-`+f+e,diagnostics:s.slice(),inclusiveEnd:s.some(e=>e.to>r)}))}if(c=r,c==d)break;for(let e=0;e<s.length;e++)s[e].to<=c&&s.splice(e--,1)}let f=o.finish();return new e(f,n,R_(f))}};function R_(e,t=null,n=0){let r=null;return e.between(n,1e9,(e,n,{spec:i})=>{if(!(t&&i.diagnostics.indexOf(t)<0)){if(!r)r=new I_(e,n,t||i.diagnostics[0]);else if(i.diagnostics.indexOf(r.diagnostic)<0)return!1;else r=new I_(r.from,n,r.diagnostic)}}),r}function z_(e,t){let n=t.pos,r=t.end||n,i=e.state.facet(e1).hideOn(e,n,r);if(i!=null)return i;let a=e.startState.doc.lineAt(t.pos);return!!(e.effects.some(e=>e.is(H_))||e.changes.touchesRange(a.from,Math.max(a.to,r)))}function B_(e,t){return e.field(G_,!1)?t:t.concat(I.appendConfig.of(m1))}function V_(e,t){return{effects:B_(e,[H_.of(t)])}}var H_=I.define(),U_=I.define(),W_=I.define(),G_=Ge.define({create(){return new L_(H.none,null,null)},update(e,t){if(t.docChanged&&e.diagnostics.size){let n=e.diagnostics.map(t.changes),r=null,i=e.panel;if(e.selected){let i=t.changes.mapPos(e.selected.from,1);r=R_(n,e.selected.diagnostic,i)||R_(n,null,i)}!n.size&&i&&t.state.facet(e1).autoPanel&&(i=null),e=new L_(n,i,r)}for(let n of t.effects)if(n.is(H_)){let r=t.state.facet(e1).autoPanel?n.value.length?s1.open:null:e.panel;e=L_.init(n.value,r,t.state)}else n.is(U_)?e=new L_(e.diagnostics,n.value?s1.open:null,e.selected):n.is(W_)&&(e=new L_(e.diagnostics,e.panel,n.value));return e},provide:e=>[Jc.from(e,e=>e.panel),q.decorations.from(e,e=>e.diagnostics)]}),K_=H.mark({class:`cm-lintRange cm-lintRange-active`});function q_(e,t,n){let{diagnostics:r}=e.state.field(G_),i,a=-1,o=-1;r.between(t-+(n<0),t+ +(n>0),(e,r,{spec:s})=>{if(t>=e&&t<=r&&(e==r||(t>e||n>0)&&(t<r||n<0)))return i=s.diagnostics,a=e,o=r,!1});let s=e.state.facet(e1).tooltipFilter;return i&&s&&(i=s(i,e.state)),i?{pos:a,end:o,above:!0,create(){return{dom:J_(e,i)}}}:null}function J_(e,t){return B(`ul`,{class:`cm-tooltip-lint`},t.map(t=>i1(e,t,!1)))}var Y_=e=>{let t=e.state.field(G_,!1);t&&t.panel||e.dispatch({effects:B_(e.state,[U_.of(!0)])});let n=Wc(e,s1.open);return n&&n.dom.querySelector(`.cm-panel-lint ul`).focus(),!0},X_=e=>{let t=e.state.field(G_,!1);return!t||!t.panel?!1:(e.dispatch({effects:U_.of(!1)}),!0)},Z_=[{key:`Mod-Shift-m`,run:Y_,preventDefault:!0},{key:`F8`,run:e=>{let t=e.state.field(G_,!1);if(!t)return!1;let n=e.state.selection.main,r=R_(t.diagnostics,null,n.to+1);return!r&&(r=R_(t.diagnostics,null,0),!r||r.from==n.from&&r.to==n.to)?!1:(e.dispatch({selection:{anchor:r.from,head:r.to},scrollIntoView:!0}),Bc(e,r.from,1,{tooltip:p1,until:e=>e.docChanged||e.newSelection.main.head<r.from||e.newSelection.main.head>r.to}),!0)}}],Q_=Zr.fromClass(class{constructor(e){this.view=e,this.timeout=-1,this.set=!0;let{delay:t}=e.state.facet(e1);this.lintTime=Date.now()+t,this.run=this.run.bind(this),this.timeout=setTimeout(this.run,t)}run(){clearTimeout(this.timeout);let e=Date.now();if(e<this.lintTime-10)this.timeout=setTimeout(this.run,this.lintTime-e);else{this.set=!1;let{state:e}=this.view,{sources:t}=e.facet(e1);t.length&&$_(t.map(e=>Promise.resolve(e(this.view))),t=>{this.view.state.doc==e.doc&&this.view.dispatch(V_(this.view.state,t.reduce((e,t)=>e.concat(t))))},e=>{qr(this.view.state,e)})}}update(e){let t=e.state.facet(e1);(e.docChanged||t!=e.startState.facet(e1)||t.needsRefresh&&t.needsRefresh(e))&&(this.lintTime=Date.now()+t.delay,this.set||(this.set=!0,this.timeout=setTimeout(this.run,t.delay)))}force(){this.set&&(this.lintTime=Date.now(),this.run())}destroy(){clearTimeout(this.timeout)}});function $_(e,t,n){let r=[],i=-1;for(let a of e)a.then(n=>{r.push(n),clearTimeout(i),r.length==e.length?t(r):i=setTimeout(()=>t(r),200)},n)}var e1=F.define({combine(e){return{sources:e.map(e=>e.source).filter(e=>e!=null),...Tt(e.map(e=>e.config),{delay:750,markerFilter:null,tooltipFilter:null,needsRefresh:null,hideOn:()=>null},{delay:Math.max,markerFilter:t1,tooltipFilter:t1,needsRefresh:(e,t)=>e?t?n=>e(n)||t(n):e:t,hideOn:(e,t)=>e?t?(n,r,i)=>e(n,r,i)||t(n,r,i):e:t,autoPanel:(e,t)=>e||t})}}});function t1(e,t){return e?t?(n,r)=>t(e(n,r),r):e:t}function n1(e,t={}){return[e1.of({source:e,config:t}),Q_,m1]}function r1(e){let t=[];if(e)e:for(let{name:n}of e){for(let e=0;e<n.length;e++){let r=n[e];if(/[a-zA-Z]/.test(r)&&!t.some(e=>e.toLowerCase()==r.toLowerCase())){t.push(r);continue e}}t.push(``)}return t}function i1(e,t,n){let r=n?r1(t.actions):[];return B(`li`,{class:`cm-diagnostic cm-diagnostic-`+t.severity},B(`span`,{class:`cm-diagnosticText`},t.renderMessage?t.renderMessage(e):t.message),t.actions?.map((n,i)=>{let a=0,o=r=>{if(r.preventDefault(),a>Date.now()-100)return;let i=R_(e.state.field(G_).diagnostics,t);i&&n.apply(e,i.from,i.to),a=Date.now()},{name:s}=n,c=r[i]?s.indexOf(r[i]):-1,l=c<0?s:[s.slice(0,c),B(`u`,s.slice(c,c+1)),s.slice(c+1)];return B(`button`,{type:`button`,class:`cm-diagnosticAction`+(n.markClass?` `+n.markClass:``),onclick:o,onmousedown:o,"aria-label":` Action: ${s}${c<0?``:` (access key "${r[i]})"`}.`},l)}),t.source&&B(`div`,{class:`cm-diagnosticSource`},t.source))}var a1=class extends Tn{constructor(e){super(),this.sev=e}eq(e){return e.sev==this.sev}toDOM(){return B(`span`,{class:`cm-lintPoint cm-lintPoint-`+this.sev})}},o1=class{constructor(e,t){this.diagnostic=t,this.id=`item_`+Math.floor(Math.random()*0xffffffff).toString(16),this.dom=i1(e,t,!0),this.dom.id=this.id,this.dom.setAttribute(`role`,`option`)}},s1=class e{constructor(e){this.view=e,this.items=[];let t=t=>{if(!(t.ctrlKey||t.altKey||t.metaKey)){if(t.keyCode==27)X_(this.view),this.view.focus();else if(t.keyCode==38||t.keyCode==33)this.moveSelection((this.selectedIndex-1+this.items.length)%this.items.length);else if(t.keyCode==40||t.keyCode==34)this.moveSelection((this.selectedIndex+1)%this.items.length);else if(t.keyCode==36)this.moveSelection(0);else if(t.keyCode==35)this.moveSelection(this.items.length-1);else if(t.keyCode==13)this.view.focus();else if(t.keyCode>=65&&t.keyCode<=90&&this.selectedIndex>=0){let{diagnostic:n}=this.items[this.selectedIndex],r=r1(n.actions);for(let i=0;i<r.length;i++)if(r[i].toUpperCase().charCodeAt(0)==t.keyCode){let t=R_(this.view.state.field(G_).diagnostics,n);t&&n.actions[i].apply(e,t.from,t.to)}}else return;t.preventDefault()}},n=e=>{for(let t=0;t<this.items.length;t++)this.items[t].dom.contains(e.target)&&this.moveSelection(t)};this.list=B(`ul`,{tabIndex:0,role:`listbox`,"aria-label":this.view.state.phrase(`Diagnostics`),onkeydown:t,onclick:n}),this.dom=B(`div`,{class:`cm-panel-lint`},this.list,B(`button`,{type:`button`,name:`close`,"aria-label":this.view.state.phrase(`close`),onclick:()=>X_(this.view)},`×`)),this.update()}get selectedIndex(){let e=this.view.state.field(G_).selected;if(!e)return-1;for(let t=0;t<this.items.length;t++)if(this.items[t].diagnostic==e.diagnostic)return t;return-1}update(){let{diagnostics:e,selected:t}=this.view.state.field(G_),n=0,r=!1,i=null,a=new Set;for(e.between(0,this.view.state.doc.length,(e,o,{spec:s})=>{for(let e of s.diagnostics){if(a.has(e))continue;a.add(e);let o=-1,s;for(let t=n;t<this.items.length;t++)if(this.items[t].diagnostic==e){o=t;break}o<0?(s=new o1(this.view,e),this.items.splice(n,0,s),r=!0):(s=this.items[o],o>n&&(this.items.splice(n,o-n),r=!0)),t&&s.diagnostic==t.diagnostic?s.dom.hasAttribute(`aria-selected`)||(s.dom.setAttribute(`aria-selected`,`true`),i=s):s.dom.hasAttribute(`aria-selected`)&&s.dom.removeAttribute(`aria-selected`),n++}});n<this.items.length&&!(this.items.length==1&&this.items[0].diagnostic.from<0);)r=!0,this.items.pop();this.items.length==0&&(this.items.push(new o1(this.view,{from:-1,to:-1,severity:`info`,message:this.view.state.phrase(`No diagnostics`)})),r=!0),i?(this.list.setAttribute(`aria-activedescendant`,i.id),this.view.requestMeasure({key:this,read:()=>({sel:i.dom.getBoundingClientRect(),panel:this.list.getBoundingClientRect()}),write:({sel:e,panel:t})=>{let n=t.height/this.list.offsetHeight;e.top<t.top?this.list.scrollTop-=(t.top-e.top)/n:e.bottom>t.bottom&&(this.list.scrollTop+=(e.bottom-t.bottom)/n)}})):this.selectedIndex<0&&this.list.removeAttribute(`aria-activedescendant`),r&&this.sync()}sync(){let e=this.list.firstChild;function t(){let t=e;e=t.nextSibling,t.remove()}for(let n of this.items)if(n.dom.parentNode==this.list){for(;e!=n.dom;)t();e=n.dom.nextSibling}else this.list.insertBefore(n.dom,e);for(;e;)t()}moveSelection(e){if(this.selectedIndex<0)return;let t=R_(this.view.state.field(G_).diagnostics,this.items[e].diagnostic);t&&this.view.dispatch({selection:{anchor:t.from,head:t.to},scrollIntoView:!0,effects:W_.of(t)})}static open(t){return new e(t)}};function c1(e,t=`viewBox="0 0 40 40"`){return`url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" ${t}>${encodeURIComponent(e)}</svg>')`}function l1(e){return c1(`<path d="m0 2.5 l2 -1.5 l1 0 l2 1.5 l1 0" stroke="${e}" fill="none" stroke-width=".7"/>`,`width="6" height="3"`)}var u1=q.baseTheme({".cm-diagnostic":{padding:`3px 6px 3px 8px`,marginLeft:`-1px`,display:`block`,whiteSpace:`pre-wrap`},".cm-diagnostic-error":{borderLeft:`5px solid #d11`},".cm-diagnostic-warning":{borderLeft:`5px solid orange`},".cm-diagnostic-info":{borderLeft:`5px solid #999`},".cm-diagnostic-hint":{borderLeft:`5px solid #66d`},".cm-diagnosticAction":{font:`inherit`,border:`none`,padding:`2px 4px`,backgroundColor:`#444`,color:`white`,borderRadius:`3px`,marginLeft:`8px`,cursor:`pointer`},".cm-diagnosticSource":{fontSize:`70%`,opacity:.7},".cm-lintRange":{backgroundPosition:`left bottom`,backgroundRepeat:`repeat-x`,paddingBottom:`0.7px`},".cm-lintRange-error":{backgroundImage:l1(`#f11`)},".cm-lintRange-warning":{backgroundImage:l1(`orange`)},".cm-lintRange-info":{backgroundImage:l1(`#999`)},".cm-lintRange-hint":{backgroundImage:l1(`#66d`)},".cm-lintRange-active":{backgroundColor:`#ffdd9980`},".cm-tooltip-lint":{padding:0,margin:0},".cm-lintPoint":{position:`relative`,"&:after":{content:`""`,position:`absolute`,bottom:0,left:`-2px`,borderLeft:`3px solid transparent`,borderRight:`3px solid transparent`,borderBottom:`4px solid #d11`}},".cm-lintPoint-warning":{"&:after":{borderBottomColor:`orange`}},".cm-lintPoint-info":{"&:after":{borderBottomColor:`#999`}},".cm-lintPoint-hint":{"&:after":{borderBottomColor:`#66d`}},".cm-panel.cm-panel-lint":{position:`relative`,"& ul":{maxHeight:`100px`,overflowY:`auto`,"& [aria-selected]":{backgroundColor:`#ddd`,"& u":{textDecoration:`underline`}},"&:focus [aria-selected]":{background_fallback:`#bdf`,backgroundColor:`Highlight`,color_fallback:`white`,color:`HighlightText`},"& u":{textDecoration:`none`},padding:0,margin:0},"& [name=close]":{position:`absolute`,top:`0`,right:`2px`,background:`inherit`,border:`none`,font:`inherit`,padding:0,margin:0}},"&dark .cm-lintRange-active":{backgroundColor:`#86714a80`},"&dark .cm-panel.cm-panel-lint ul":{"& [aria-selected]":{backgroundColor:`#2e343e`}}});function d1(e){return e==`error`?4:e==`warning`?3:e==`info`?2:1}function f1(e){let t=`hint`,n=1;for(let r of e){let e=d1(r.severity);e>n&&(n=e,t=r.severity)}return t}var p1=zc(q_,{hideOn:z_}),m1=[G_,q.decorations.compute([G_],e=>{let{selected:t,panel:n}=e.field(G_);return!t||!n||t.from==t.to?H.none:H.set([K_.range(t.from,t.to)])}),p1,u1],h1=[Sl(),El(),tc(),Yf(),Bd(),Fs(),Gs(),R.allowMultipleSelections.of(!0),pd(),Kd(Yd,{fallback:!0}),of(),g_(),N_(),gc(),yc(),cc(),_h(),gs.of([...S_,...nh,...og,...mp,...jd,...P_,...Z_])],g1=gf.define(c),Q=l(),_1=Hd.define([{tag:Z.keyword,color:`var(--syn-keyword)`,fontWeight:`600`},{tag:Z.typeName,color:`var(--syn-type)`},{tag:Z.className,color:`var(--syn-event)`},{tag:Z.special(Z.variableName),color:`var(--syn-name)`},{tag:Z.string,color:`var(--syn-string)`},{tag:Z.number,color:`var(--syn-number)`},{tag:Z.atom,color:`var(--syn-number)`},{tag:Z.comment,color:`var(--syn-comment)`,fontStyle:`italic`},{tag:Z.operator,color:`var(--syn-op)`}]),v1=q.theme({"&":{height:`100%`,fontSize:`var(--editor-font, 13px)`,backgroundColor:`var(--editor-bg)`,color:`var(--fg)`},".cm-scroller":{fontFamily:`var(--mono)`,lineHeight:`1.5`},".cm-gutters":{backgroundColor:`var(--editor-bg)`,color:`var(--muted)`,border:`none`},".cm-activeLine, .cm-activeLineGutter":{backgroundColor:`var(--active-line)`},"&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection":{backgroundColor:`var(--selection) !important`},".cm-cursor":{borderLeftColor:`var(--fg)`},".cm-tooltip":{backgroundColor:`var(--panel)`,color:`var(--fg)`,border:`1px solid var(--border)`},".cm-flashLine":{backgroundColor:`var(--flash)`},".cm-lineNumbers .cm-gutterElement.cm-errorLineNumber":{color:`var(--bad)`,fontWeight:`600`},"&.cm-lineWrapping .cm-line":{paddingLeft:`calc(2ch + 6px)`,textIndent:`-2ch`}}),y1=new class extends tl{elementClass=`cm-errorLineNumber`},b1=I.define(),x1=Ge.define({create:()=>z.empty,update(e,t){for(let e of t.effects)if(e.is(b1)){let n=t.state.doc,r=[...new Set(e.value.filter(e=>e>=1&&e<=n.lines))].sort((e,t)=>e-t);return z.of(r.map(e=>y1.range(n.line(e).from)))}return e.map(t.changes)},provide:e=>nl.from(e)});function S1({path:e,value:t,diagnostics:n,jump:r,onChange:i,onRun:a}){let o=(0,u.useRef)(null),s=(0,u.useRef)(void 0),c=(0,u.useRef)(new Map),l=(0,u.useRef)(e),d=(0,u.useRef)({onChange:i,onRun:a});d.current={onChange:i,onRun:a};let f=(0,u.useRef)([h1,Je.highest(gs.of([{key:`Mod-Enter`,run:()=>(d.current.onRun(),!0)}])),gs.of([rh]),g1,q.lineWrapping,Kd(_1),v1,x1,n1(null),q.updateListener.of(e=>{e.docChanged&&d.current.onChange(l.current,e.state.doc.toString())})]),p=(e,t)=>{let n=c.current.get(e);return n&&n.doc.toString()===t?n:R.create({doc:t,extensions:f.current})};return(0,u.useEffect)(()=>(s.current=new q({state:p(e,t),parent:o.current}),()=>s.current?.destroy()),[]),(0,u.useEffect)(()=>{let n=s.current;l.current===e?n.state.doc.toString()!==t&&n.setState(p(e,t)):(c.current.set(l.current,n.state),l.current=e,n.setState(p(e,t)))},[e,t]),(0,u.useEffect)(()=>{let e=s.current,t=e.state.doc,r=n.filter(e=>e.line>=1&&e.line<=t.lines).map(e=>{let n=t.line(e.line),r=Math.min(n.from+Math.max(e.col-1,0),n.to),i=/^\w+/.exec(t.sliceString(r,n.to))?.[0].length??0;return{from:r,to:Math.max(r+i,r===n.to?r:r+1),severity:`error`,message:e.message}});e.dispatch(V_(e.state,r)),e.dispatch({effects:b1.of(n.map(e=>e.line))})},[n,e,t]),(0,u.useEffect)(()=>{if(!r)return;let e=s.current,t=e.state.doc,n=t.line(Math.min(Math.max(r.line,1),t.lines));e.dispatch({selection:{anchor:n.from},effects:q.scrollIntoView(n.from,{y:`center`})}),r.focus!==!1&&e.focus()},[r]),(0,Q.jsx)(`div`,{className:`editor`,ref:o})}var C1=class{worker;nextId=1;pending=new Map;constructor(){this.start()}start(){this.worker=new Worker(new URL(new URL(`p.worker-DH8esQuI.js`,import.meta.url).href,``+import.meta.url),{type:`module`}),this.worker.onmessage=e=>{let t=this.pending.get(e.data.id);if(t){if(e.data.progress)return t.onProgress?.(e.data.progress);this.pending.delete(e.data.id),e.data.error?t.reject(Error(e.data.error)):t.resolve(e.data.result)}}}send(e,t){let n=this.nextId++;return new Promise((r,i)=>{this.pending.set(n,{resolve:r,reject:i,onProgress:t}),this.worker.postMessage({id:n,req:e})})}compile(e){return this.send({kind:`compile`,files:e})}check(e,t){return this.send({kind:`check`,...e},t)}run(e,t,n){return this.send({kind:`run`,files:e,args:t},n)}cancel(){this.worker.terminate();for(let e of this.pending.values())e.reject(Error(`cancelled`));this.pending.clear(),this.start()}},w1={actor:`M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0`,message:`M3 5h18v14H3z M3 5l9 7 9-7`,rule:`M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z M8 12l3 3 5-6`,failure:`M12 3L2 21h20z M12 9v5 M12 17v1`,code:`M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18`,model:`M3 3h6v6H3z M15 15h6v6h-6z M6 9v9h9 M9 6h9v9`,replay:`M5 4l15 8-15 8z`,console:`M4 6l6 6-6 6 M13 18h7`,check:`M4 12l5 5L20 6`};function T1({name:e}){return(0,Q.jsx)(`svg`,{className:`ui-icon`,width:`18`,height:`18`,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:`1.7`,strokeLinecap:`round`,strokeLinejoin:`round`,"aria-hidden":`true`,children:(0,Q.jsx)(`path`,{d:w1[e]})})}function E1(e,t=-1){let n=e?.steps[t];if(!e||!n)return;let r=n.kind===`dequeue`&&n.peer!==void 0?e.steps[n.peer]:n.kind===`send`?n:void 0,i=r?.lane??(n.kind===`monitor`?n.to:n.lane),a=r?.to??(n.kind===`monitor`||n.kind===`dequeue`?n.lane:n.to??n.lane);return{step:n,from:i,to:a,fromId:i===void 0?void 0:e.lanes[i].id,toId:a===void 0?void 0:e.lanes[a].id,event:r?.label??n.label,payload:n.payload??r?.payload,delivery:n.kind===`dequeue`,message:!!r||n.kind===`monitor`}}function D1(e,t){let n=t.lane===void 0?`The model`:e.lanes[t.lane].label,r=t.to===void 0?`another actor`:e.lanes[t.to].label,i=t.payload===void 0?``:` with ${JSON.stringify(t.payload)}`;if(t.inspection?.write){let e=t.inspection.write;return`${n} writes ${e.name}: ${e.before} → ${e.after}.${e.unchanged?` The value stays the same.`:``}`}if(t.inspection)return`${n}: ${t.inspection.phase===`after`?`assignment completed`:`about to execute this statement`}.`;switch(t.kind){case`create`:return`${t.lane===t.to?`${r} is created`:`${n} creates ${r}`}. Each actor has its own state and data.`;case`send`:return`${n} sends ${t.label}${i} to ${r}. Sending queues the message; it does not execute the receiver's handler.`;case`dequeue`:return`${n} takes ${t.label}${i} from its inbox and begins or resumes handling it.`;case`state`:return`${n} enters ${t.label}.${t.hot?` This is a hot state: the model requires progress out of it.`:``}`;case`monitor`:return`${n} observes ${t.label}${i} to check a rule. An observer is separate from the actors implementing the system.`;case`error`:return`This execution violates a rule or encounters a runtime failure. Inspect the preceding messages and assignments to understand how it reached this point.`;case`raise`:return`${n} raises an event for itself, interrupting its current action.`;case`halt`:return`${n} stops.`;case`print`:return`The model prints a message: ${t.log}`;default:return t.log}}function O1(e,t){let n=new Map;for(let r=0;r<=t;r++){let t=e.steps[r],i=t.kind===`create`?t.to:t.lane;if(i!==void 0&&!n.has(i)&&n.set(i,{inbox:[]}),t.to!==void 0&&t.kind===`send`){let e=n.get(t.to)??{inbox:[]};e.inbox.push(r),n.set(t.to,e)}if(t.lane===void 0)continue;let a=n.get(t.lane);t.kind===`state`&&(a.state=t.label),t.inspection&&(a.snapshot=t.inspection,a.at=r,a.state=t.inspection.state),t.kind===`dequeue`&&t.peer!==void 0&&(a.inbox=a.inbox.filter(e=>e!==t.peer))}return n}function k1(e){return e.kind===`error`?`failure`:e.inspection?.write?`code`:[`send`,`dequeue`,`announce`].includes(e.kind)?`message`:e.kind===`monitor`?`rule`:`actor`}function A1(e,t){let n=t.lane===void 0?`Model`:e.lanes[t.lane].label;return t.inspection?.write?`${n} writes ${t.inspection.write.name}`:t.kind===`error`?`Execution stops here`:t.kind===`send`?`${n} sends ${t.label}`:t.kind===`dequeue`?`${n} handles ${t.label}`:t.kind===`state`?`${n} enters ${t.label}`:t.kind===`create`?`${e.lanes[t.to??t.lane??0]?.label??`Actor`} is created`:`${n} · ${t.label}`}function j1({trace:e,cursor:t,rows:n,stale:r,onSelect:i,onOpen:a}){let o=(0,u.useMemo)(()=>O1(e,t),[e,t]),s=n.indexOf(t),c=Math.max(0,Math.min(s-1,n.length-3));return(0,Q.jsxs)(`div`,{className:`execution-notebook`,children:[(0,Q.jsxs)(`section`,{className:`actor-strip`,"aria-label":`Actor states at this step`,children:[(0,Q.jsxs)(`h3`,{children:[(0,Q.jsx)(T1,{name:`actor`}),` Actors at this step`]}),(0,Q.jsx)(`div`,{className:`actor-strip-cards`,children:[...o].map(([n,r])=>(0,Q.jsxs)(`div`,{className:`actor-state-card ${e.steps[t]?.lane===n?`current`:``}`,children:[(0,Q.jsxs)(`strong`,{children:[(0,Q.jsx)(T1,{name:e.lanes[n].monitor?`rule`:`actor`}),e.lanes[n].label]}),(0,Q.jsx)(`span`,{children:r.state??`Starting`}),(0,Q.jsxs)(`small`,{children:[r.inbox.length,` queued`]})]},n))})]}),(0,Q.jsxs)(`section`,{className:`notebook-events`,"aria-label":`Execution notebook`,children:[(0,Q.jsxs)(`h3`,{children:[(0,Q.jsx)(T1,{name:`replay`}),` Execution notebook `,(0,Q.jsxs)(`span`,{children:[n.length,` steps`]})]}),c>0&&(0,Q.jsx)(`button`,{className:`notebook-more`,onClick:()=>i(n[Math.max(0,c-3)]),children:`↑ Earlier events`}),(0,Q.jsx)(`ol`,{children:n.slice(c,c+3).map((n,o)=>{let s=e.steps[n],l=n===t,u=E1(e,n),d=s.inspection?.write,f=s.inspection?.source??e.steps.slice(0,n).reverse().find(e=>e.lane===s.lane&&e.inspection)?.inspection?.source;return(0,Q.jsxs)(`li`,{className:`notebook-event ${l?`selected`:``} ${s.kind===`error`?`failed`:``}`,children:[(0,Q.jsxs)(`button`,{className:`notebook-event-title`,"aria-current":l?`step`:void 0,onClick:()=>i(n),children:[(0,Q.jsx)(`span`,{className:`notebook-number`,children:c+o+1}),(0,Q.jsx)(T1,{name:k1(s)}),(0,Q.jsx)(`strong`,{children:A1(e,s)})]}),l&&(0,Q.jsxs)(`div`,{className:`notebook-event-body`,children:[u.message&&(0,Q.jsxs)(`div`,{className:`event-route`,children:[(0,Q.jsx)(`span`,{children:u.fromId??`Sender not recorded`}),(0,Q.jsx)(T1,{name:`message`}),(0,Q.jsx)(`span`,{children:u.toId})]}),u.payload!==void 0&&(0,Q.jsxs)(`div`,{className:`event-payload`,children:[(0,Q.jsx)(`span`,{children:u.message?`Message data`:`Input data`}),(0,Q.jsx)(`pre`,{children:typeof u.payload==`string`?u.payload:JSON.stringify(u.payload,null,2)})]}),d&&(0,Q.jsxs)(`div`,{className:`event-write`,children:[(0,Q.jsx)(`code`,{children:d.name}),(0,Q.jsx)(`span`,{children:d.before}),(0,Q.jsx)(`b`,{children:`→`}),(0,Q.jsx)(`strong`,{children:d.after}),d.unchanged&&(0,Q.jsx)(`small`,{children:`unchanged`})]}),(0,Q.jsx)(`p`,{children:D1(e,s)}),(0,Q.jsxs)(`div`,{className:`notebook-links`,children:[f&&(0,Q.jsxs)(`button`,{className:`link`,disabled:r,onClick:()=>a(f),children:[(0,Q.jsx)(T1,{name:`code`}),s.inspection?`Open statement`:`Last captured statement`,` · line `,f.line]}),s.kind===`dequeue`&&s.peer!==void 0&&(0,Q.jsx)(`button`,{className:`link`,onClick:()=>i(s.peer),children:`Go to matching send`})]})]})]},n)})}),c+3<n.length&&(0,Q.jsx)(`button`,{className:`notebook-more`,onClick:()=>i(n[c+3]),children:`Later events ↓`})]})]})}var $=e=>typeof e==`string`?e:void 0;function M1(e){let t=JSON.parse(e),n=[],r=new Map,i=[],a=new Map,o,s,c=(e,t=!1)=>{if(!e)return;let i=r.get(e);return i===void 0&&(i=n.length,n.push({id:e,label:e,monitor:t}),r.set(e,i)),i},l=e=>JSON.stringify(e??null);for(let{type:e,details:n}of t){let t=n.log??e,u=n.payload===`null`?void 0:n.payload;switch(e){case`Inspection`:{let e=n.inspection;i.push({kind:`note`,lane:c($(n.id)),label:e.source.text.split(`
`)[0],log:t,inspection:e});break}case`CreateMonitor`:c($(n.monitor),!0);break;case`CreateStateMachine`:{let e=c($(n.id)),a=r.get($(n.creatorName)??``);i.push({kind:`create`,lane:a??e,to:e,label:`new`,log:t,payload:u});break}case`StateTransition`:case`MonitorStateTransition`:n.isEntry&&i.push({kind:`state`,lane:c($(n.id)??$(n.monitor),e===`MonitorStateTransition`),label:$(n.state)??`?`,log:t,hot:n.isInHotState===!0||/enters hot state/.test(t)});break;case`SendEvent`:{let e=c($(n.sender)),r=c($(n.target)),o=i.length;if(i.push({kind:`send`,lane:e,to:r,label:$(n.event)??`?`,log:t,payload:u}),r!==void 0){let e=a.get(r)??[];e.push({event:$(n.event)??``,key:l(u),step:o}),a.set(r,e)}break}case`DequeueEvent`:case`ReceiveEvent`:{let e=c($(n.id)),r=$(n.event)??`?`,o=i.length,s={kind:`dequeue`,lane:e,label:r,log:t,payload:u};if(e!==void 0){let t=a.get(e)??[],n=t.findIndex(e=>e.event===r&&e.key===l(u));n<0&&(n=t.findIndex(e=>e.event===r)),n>=0&&(s.peer=t[n].step,i[t[n].step].peer=o,t.splice(n,1))}i.push(s);break}case`MonitorProcessEvent`:i.push({kind:`monitor`,lane:c($(n.monitor),!0),to:r.get($(n.sender)??``),label:$(n.event)??`?`,log:t,payload:u});break;case`Announce`:i.push({kind:`announce`,lane:c($(n.id)),label:`announce ${$(n.event)}`,log:t,payload:u});break;case`RaiseEvent`:case`MonitorRaiseEvent`:i.push({kind:`raise`,lane:c($(n.id)??$(n.monitor)),label:`raise ${$(n.event)}`,log:t});break;case`Print`:i.push({kind:`print`,label:t,log:t});break;case`Halt`:i.push({kind:`halt`,lane:c($(n.id)),label:`halt`,log:t});break;case`AssertionFailure`:{o=$(n.error)??t;let e=[...r.keys()].filter(e=>o.includes(e)).sort((e,t)=>t.length-e.length)[0],a=[...i].reverse().find(e=>e.lane!==void 0)?.lane;i.push({kind:`error`,lane:e===void 0?a:r.get(e),label:o,log:t});break}case`StrategyDescription`:s=$(n.strategyDescription);break;case`GotoState`:case`WaitMultipleEvents`:break;default:i.push({kind:`note`,lane:c($(n.id)??$(n.monitor)),label:e,log:t,payload:u})}}let u=n.map((e,t)=>t).sort((e,t)=>Number(n[e].monitor)-Number(n[t].monitor)||e-t),d=new Map(u.map((e,t)=>[e,t])),f=e=>e===void 0?void 0:d.get(e);return{lanes:u.map(e=>n[e]),steps:i.map(e=>({...e,lane:f(e.lane),to:f(e.to)})),error:o,strategy:s}}function N1(e){if(e==null)return``;if(typeof e!=`object`)return String(e);let t=JSON.stringify(e);return t.length>60?t.slice(0,57)+`…`:t}function P1(e){let t=new Map;e?.lanes.forEach((e,n)=>t.set(n,e.id.replace(/\(.*$/,``).replace(/^.*\./,``)));for(let n of e?.steps??[])n.lane!==void 0&&n.inspection&&t.set(n.lane,n.inspection.machine);return t}function F1(e){let t=e.split(`
`).flatMap(e=>e.match(/.{1,36}(?:\s|$)|.{1,36}/g)?.map(e=>e.trim())??[``]);return{text:t.join(`
`),width:Math.max(20,...t.map(e=>e.length*7))+12,height:t.length*16+8}}function I1(e,t){let n=P1(t),r=t?t.lanes.flatMap((t,r)=>{let i=e.machines.find(e=>e.name===n.get(r));return i?[{...i,identity:t.id,lane:r}]:[]}):e.machines.filter(e=>e.kind===`machine`).map(e=>({...e,identity:e.name,lane:void 0})),i=new Map(r.map((e,t)=>[e.identity,`m${t}`])),a={},o={},s={},c=[];for(let e of r){let n=i.get(e.identity),r=e.identity+(e.kind===`spec`?` · rule`:``);a[n]={kind:`machine`,machine:e.name,lane:e.lane,label:r},s[n]=e.source;let l=e.states.map((r,i)=>{let o=`${n}-s${i}`;return a[o]={kind:`state`,machine:e.name,lane:e.lane,state:r.name,label:r.name,start:r.start},s[o]=r.source,{id:o,width:Math.max(t?240:140,Math.min(350,r.name.length*8+28)),height:56}}),u=[];for(let[t,r]of e.states.entries())for(let i of r.actions)for(let r of i.targets){let a=e.states.findIndex(e=>e.name===r.state);if(a<0)continue;let c=`${n}-t${u.length}`;o[c]={kind:`transition`,conditional:r.conditional},s[c]=r.source,u.push({id:c,sources:[`${n}-s${t}`],targets:[`${n}-s${a}`],labels:[F1(i.label+(r.guard?`\n[${r.guard}]`:``))]})}c.push({id:n,children:l,edges:u,labels:[F1(r)],ports:[],layoutOptions:{"elk.algorithm":`layered`,"elk.direction":`DOWN`,"elk.padding":t?`[top=52,left=24,bottom=136,right=24]`:`[top=52,left=24,bottom=24,right=24]`,"elk.spacing.nodeNode":`24`,"elk.layered.spacing.nodeNodeBetweenLayers":`40`,"elk.nodeLabels.placement":`INSIDE H_CENTER V_TOP`,"elk.portConstraints":`FIXED_SIDE`}})}let l=new Map,u=(e,t,n)=>{if(!e||!t||!i.has(e)||!i.has(t))return;let r=`${e}\u0000${t}`,a=l.get(r)??new Set;a.add(n),l.set(r,a)};if(t){for(let e of t.steps)e.kind===`send`&&e.lane!==void 0&&e.to!==void 0&&u(t.lanes[e.lane].id,t.lanes[e.to].id,e.label);for(let e of t.steps)e.kind===`monitor`&&e.lane!==void 0&&e.to!==void 0&&u(t.lanes[e.to].id,t.lanes[e.lane].id,e.label)}else for(let e of r)for(let t of r)for(let n of e.sent??[])t.received?.includes(n)&&u(e.name,t.name,n);let d=[];for(let[e,n]of l){let[r,a]=e.split(`\0`),s=i.get(r),l=i.get(a),u=`route${d.length}`,f=`${s}-${u}-out`,p=`${l}-${u}-in`;c.find(e=>e.id===s).ports.push({id:f,width:6,height:6,layoutOptions:{"elk.port.side":`EAST`}}),c.find(e=>e.id===l).ports.push({id:p,width:6,height:6,layoutOptions:{"elk.port.side":`WEST`}});let m=[...n];d.push({id:u,sources:[f],targets:[p],labels:[F1(m.slice(0,2).join(`
`)+(m.length>2?`\n+${m.length-2} events`:``))]}),o[u]={kind:`route`,observed:!!t,from:r,to:a}}return{graph:{id:`system`,children:c,edges:d,layoutOptions:{"elk.algorithm":`layered`,"elk.direction":`RIGHT`,"elk.edgeRouting":`ORTHOGONAL`,"elk.hierarchyHandling":`SEPARATE_CHILDREN`,"elk.padding":`[top=24,left=24,bottom=24,right=24]`,"elk.spacing.nodeNode":`60`,"elk.layered.spacing.nodeNodeBetweenLayers":`90`,"elk.spacing.edgeNode":`24`,"elk.layered.spacing.edgeNodeBetweenLayers":`30`}},nodes:a,edges:o,sources:s}}function L1(e,t=-1){let n=P1(e),r=new Map;for(let n of e?.steps.slice(0,t+1)??[])n.lane!==void 0&&(n.kind===`state`&&r.set(n.lane,n.label),n.inspection&&r.set(n.lane,n.inspection.state));let i=new Set;for(let[e,t]of r)i.add(JSON.stringify([n.get(e),t]));let a=e?.steps[t];return{active:i,failed:a?.kind===`error`&&a.lane!==void 0?JSON.stringify([n.get(a.lane),r.get(a.lane)]):void 0}}function R1({model:e,trace:t,cursor:n,onOpen:r,readOnly:i=!1,replayControls:a}){let o=(0,u.useMemo)(()=>I1(e,t),[e,t]),[s,c]=(0,u.useState)(),[l,d]=(0,u.useState)(1),[f,p]=(0,u.useState)(!1),[m,h]=(0,u.useState)(!0),g=(0,u.useRef)(null),_=(0,u.useId)().replace(/:/g,``),v=(0,u.useMemo)(()=>L1(t,n),[t,n]);(0,u.useEffect)(()=>{let e=new Worker(new URL(new URL(`layout.worker-CEUDWnBs.js`,import.meta.url).href,``+import.meta.url),{type:`module`});return e.onmessage=e=>c({input:o,...e.data}),e.onerror=e=>c({input:o,error:e.message||`Layout worker failed`}),e.postMessage({graph:o.graph}),()=>e.terminate()},[o]);let y=(0,u.useMemo)(()=>t?O1(t,n??-1):new Map,[t,n]),b=E1(t,n),x=matchMedia(`(prefers-reduced-motion: reduce)`).matches,S=s?.input===o,C=s?.graph?.width??640,w=s?.graph?.height??300,ee=()=>{let e=g.current;if(!e)return 1;let t=parseFloat(getComputedStyle(e).maxHeight),n=(t>0?t:e.clientHeight)-8;return Math.max(.1,Math.min(1,(e.clientWidth-8)/C,n/w))},T=S&&!!s?.graph;(0,u.useEffect)(()=>{let e=g.current;if(!m||!e||!T)return;let t=()=>d(ee());t();let n=new ResizeObserver(t);return n.observe(e),()=>n.disconnect()},[m,T,C,w]),(0,u.useEffect)(()=>{let e=g.current;if(!e)return;let t=(t,n,r)=>{h(!1),d(i=>{let a=Math.min(4,Math.max(.1,i*t)),o=e.getBoundingClientRect(),s=n-o.left,c=r-o.top,l=a/i;return requestAnimationFrame(()=>{e.scrollLeft=(e.scrollLeft+s)*l-s,e.scrollTop=(e.scrollTop+c)*l-c}),a})},n=e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();let n=Math.max(-25,Math.min(25,e.deltaY*(e.deltaMode===1?5:1)));t(Math.exp(-n*.01),e.clientX,e.clientY)},r=1,i=e=>{e.preventDefault(),r=1},a=e=>{let n=e;e.preventDefault(),t(n.scale/r,n.clientX,n.clientY),r=n.scale};return e.addEventListener(`wheel`,n,{passive:!1}),e.addEventListener(`gesturestart`,i),e.addEventListener(`gesturechange`,a),()=>{e.removeEventListener(`wheel`,n),e.removeEventListener(`gesturestart`,i),e.removeEventListener(`gesturechange`,a)}},[T]);let E=e=>{!i&&o.sources[e]&&(p(!1),r(o.sources[e]))},D=e=>({role:`button`,tabIndex:i?-1:0,"aria-disabled":i,onClick:t=>{t.stopPropagation(),E(e)},onKeyDown:t=>{(t.key===`Enter`||t.key===` `)&&(t.preventDefault(),t.stopPropagation(),E(e))}}),O=(e=[],t=!1)=>e.map((e,n)=>(0,Q.jsxs)(`g`,{transform:`translate(${e.x??0} ${e.y??0})`,children:[t&&(0,Q.jsx)(`rect`,{className:`system-label-bg`,width:e.width,height:e.height,rx:`3`}),(0,Q.jsx)(`text`,{className:t?`system-edge-label`:`system-machine-label`,x:(e.width??0)/2,y:`17`,textAnchor:`middle`,children:e.text?.split(`
`).map((t,n)=>(0,Q.jsx)(`tspan`,{x:(e.width??0)/2,dy:n?16:0,children:t},n))})]},n)),te=e=>{let t=o.edges[e.id],n=t?.kind===`route`,r=!!o.sources[e.id],i=b?.message&&t.from===b.fromId&&t.to===b.toId;return(0,Q.jsxs)(`g`,{className:`system-edge ${n?`route`:`transition`} ${i?`current`:``}`,...r?D(e.id):{},"aria-label":e.labels?.map(e=>e.text).join(` `),children:[e.sections?.map((e,r)=>{let i=[e.startPoint,...e.bendPoints??[],e.endPoint];return(0,Q.jsx)(`path`,{d:i.map((e,t)=>`${t?`L`:`M`}${e.x},${e.y}`).join(` `),fill:`none`,stroke:n?`var(--accent)`:`var(--muted)`,strokeWidth:`1.6`,strokeDasharray:n?t.observed?void 0:`6 4`:t?.conditional?`4 3`:void 0,markerEnd:`url(#${_}-${n?`route`:`state`})`},r)}),O(e.labels,!0)]},e.id)},ne=e=>{let r=o.nodes[e.id];if(!r)return null;let i=JSON.stringify([r.machine,r.state]),a=r.lane===void 0?void 0:y.get(r.lane),s=r.kind===`state`&&(t?a?.state===r.state:v.active.has(i)),c=s&&(t?t.steps[n??-1]?.kind===`error`&&t.steps[n??-1]?.lane===r.lane:v.failed===i),l=r.kind===`machine`&&r.lane!==void 0&&b?.step.lane===r.lane,u=a?.inbox??[],d=a?.snapshot,f=d?Object.entries({...d.fields,...d.locals}):[],p=b&&b.step.lane===r.lane?b.step.inspection?.write:void 0;return(0,Q.jsxs)(`g`,{transform:`translate(${e.x??0} ${e.y??0})`,className:`system-node ${r.kind} ${s?`active`:``} ${c?`failed`:``} ${l?`working`:``}`,...r.kind===`state`?D(e.id):{},"aria-label":r.kind===`state`?`Open state ${r.label}`:void 0,children:[(0,Q.jsx)(`rect`,{width:e.width,height:e.height,rx:r.kind===`machine`?14:10}),r.kind===`machine`?(0,Q.jsx)(`g`,{className:`system-title`,...D(e.id),"aria-label":`Open machine ${r.label}`,children:O(e.labels)}):(0,Q.jsxs)(`g`,{className:`system-title`,children:[(0,Q.jsx)(`text`,{className:`system-state-label`,x:(e.width??0)/2,y:r.start?28:38,textAnchor:`middle`,children:r.label}),r.start&&(0,Q.jsx)(`text`,{className:`system-start-label`,x:(e.width??0)/2,y:`47`,textAnchor:`middle`,children:`start`})]}),e.edges?.map(te),e.children?.map(ne),r.kind===`machine`&&t&&(0,Q.jsxs)(`g`,{className:`system-live-data`,transform:`translate(16 ${(e.height??200)-108})`,children:[(0,Q.jsxs)(`text`,{y:`14`,children:[`Inbox · `,u.length,` queued`]}),(0,Q.jsxs)(`text`,{y:`34`,children:[(0,Q.jsx)(`title`,{children:u.map(e=>`${t.steps[e].label} ${N1(t.steps[e].payload)}`).join(`
`)}),u.length?`${t.steps[u[0]].label} ${N1(t.steps[u[0]].payload)}`.slice(0,36):`No pending messages`]}),(0,Q.jsxs)(`text`,{y:`58`,className:p?`system-write`:``,children:[(0,Q.jsx)(`title`,{children:p?`${p.name}: ${p.before} → ${p.after}`:f.map(([e,t])=>`${e} = ${t}`).join(`
`)}),(p?`${p.name}: ${p.before} → ${p.after}`:f.slice(0,2).map(([e,t])=>`${e}=${t}`).join(` · `)).slice(0,36)]}),(0,Q.jsx)(`text`,{y:`80`,className:`system-capture`,children:d?`Values captured at step ${a.at+1}`:a?`No values captured yet`:`Not created yet`})]})]},e.id)},re=(()=>{if(!S||!s?.graph||!b?.message)return null;let e=(s.graph.edges?.find(e=>o.edges[e.id]?.from===b.fromId&&o.edges[e.id]?.to===b.toId))?.sections?.[0];if(!e)return null;let t=[e.startPoint,...e.bendPoints??[],e.endPoint];if(b.delivery){let e=s.graph.children?.find(e=>o.nodes[e.id]?.lane===b.to),n=e?.children?.find(e=>o.nodes[e.id]?.state===y.get(b.to)?.state);e&&n&&t.push({x:(e.x??0)+(n.x??0)+(n.width??0)/2,y:(e.y??0)+(n.y??0)+(n.height??0)/2})}let r=t.map((e,t)=>`${t?`L`:`M`}${e.x},${e.y}`).join(` `),i=t[t.length-1],a=`${b.event}${b.payload===void 0?``:` · ${N1(b.payload)}`}`,c=Math.min(300,Math.max(100,a.length*7+24));return(0,Q.jsxs)(`g`,{className:`system-message`,"aria-label":`${b.delivery?`Handling`:`Sending`} ${a}`,transform:x?`translate(${i.x} ${i.y})`:void 0,children:[!x&&(0,Q.jsx)(`animateMotion`,{path:r,dur:`0.85s`,fill:`freeze`,keyPoints:b.delivery?`0.8;1`:`0;1`,keyTimes:`0;1`,calcMode:`linear`}),(0,Q.jsx)(`rect`,{x:-c/2,y:`-18`,width:c,height:`36`,rx:`10`}),(0,Q.jsx)(`text`,{textAnchor:`middle`,y:`5`,children:a.slice(0,38)}),(0,Q.jsx)(`title`,{children:a})]},n)})();return(0,Q.jsxs)(`div`,{className:`system-diagram ${f?`expanded`:``}`,onKeyDown:e=>{e.key===`Escape`&&p(!1)},children:[(0,Q.jsxs)(`div`,{className:`model-toolbar`,children:[(0,Q.jsx)(`strong`,{children:`All machines`}),(0,Q.jsxs)(`div`,{className:`system-zoom`,children:[(0,Q.jsx)(`button`,{"aria-label":`Zoom out system map`,title:`Zoom out (or pinch)`,onClick:()=>{h(!1),d(e=>Math.max(.1,e/1.25))},children:`−`}),(0,Q.jsx)(`button`,{"aria-pressed":m,title:`Fit the diagram to the panel`,onClick:()=>{h(!0),d(ee())},children:`Fit`}),(0,Q.jsx)(`button`,{"aria-label":`Zoom in system map`,title:`Zoom in (or pinch)`,onClick:()=>{h(!1),d(e=>Math.min(4,e*1.25))},children:`+`}),(0,Q.jsx)(`button`,{onClick:()=>p(e=>!e),children:f?`Close expanded diagram`:`Expand`})]})]}),f&&a,(0,Q.jsxs)(`details`,{className:`diagram-help`,children:[(0,Q.jsx)(`summary`,{children:`Diagram key`}),(0,Q.jsxs)(`div`,{className:`system-legend`,"aria-label":`Diagram key`,children:[(0,Q.jsxs)(`span`,{children:[(0,Q.jsx)(`i`,{className:`legend-state`}),`State changes`]}),(0,Q.jsxs)(`span`,{children:[(0,Q.jsx)(`i`,{className:t?`legend-route observed`:`legend-route`}),t?`Observed event routes`:`Compatible event routes`]})]}),(0,Q.jsx)(`p`,{className:`model-hint`,children:t?`Routes cover the recorded execution. Each box is an actor. Sends enter its inbox; deliveries enter its current state.`:`Run Check to see actual routes. Select a machine or state to open its code.`})]}),!S&&(0,Q.jsx)(`p`,{role:`status`,children:`Arranging state machines…`}),S&&s.error&&(0,Q.jsxs)(`p`,{role:`alert`,children:[`Could not arrange this diagram. `,s.error]}),S&&s.graph&&(0,Q.jsx)(`div`,{className:`system-viewport`,ref:g,children:(0,Q.jsxs)(`svg`,{className:`system-svg ${b?.message?`has-message`:``}`,"aria-label":`Linked state-machine diagram`,viewBox:`0 0 ${C} ${w}`,style:{width:l*C},children:[(0,Q.jsx)(`defs`,{children:[`state`,`route`].map(e=>(0,Q.jsx)(`marker`,{id:`${_}-${e}`,markerWidth:`8`,markerHeight:`8`,refX:`7`,refY:`4`,orient:`auto`,children:(0,Q.jsx)(`path`,{d:`M0 0 L8 4 L0 8 Z`,fill:e===`route`?`var(--accent)`:`var(--muted)`})},e))}),s.graph.children?.map(ne),s.graph.edges?.map(te),re]})}),b&&(0,Q.jsxs)(`div`,{className:`system-activity`,"aria-live":`polite`,children:[(0,Q.jsxs)(`strong`,{children:[b.delivery?`Handling`:b.step.kind===`send`?`Sending`:b.step.inspection?.write?`Data changed`:`Executing`,` · `,b.fromId??b.toId??`model`,b.toId&&b.fromId!==b.toId?` → ${b.toId}`:``]}),(0,Q.jsx)(`code`,{children:b.step.inspection?.write?`${b.step.inspection.write.name}: ${b.step.inspection.write.before} → ${b.step.inspection.write.after}`:b.event}),b.payload!==void 0&&(0,Q.jsx)(`pre`,{children:typeof b.payload==`string`?b.payload:JSON.stringify(b.payload,null,2)})]})]})}function z1(e,t){let n=e[t],r=n.peer===void 0?void 0:e[n.peer]?.lane;return[n.lane,n.to,r].filter(e=>e!==void 0)}function B1(e,t){let n=e.steps.map((e,t)=>t);if(!t.size)return{rows:n,cols:e.lanes.map((e,t)=>t)};let r=n.filter(n=>{let r=e.steps[n];return r.kind===`error`||r.kind===`print`||z1(e.steps,n).some(e=>t.has(e))}),i=new Set(t);for(let t of r)for(let n of z1(e.steps,t))i.add(n);return{rows:r,cols:e.lanes.map((e,t)=>t).filter(e=>i.has(e))}}var V1=150,H1=96,U1=30,W1=10,G1=44,K1=.35,q1=56,J1=2.5,Y1=6,X1=e=>t=>t*e+e/2,Z1=e=>W1+e*U1+U1/2,Q1=e=>Math.min(J1,Math.max(K1,e)),$1=7.2;function e0(e,t){let n=Math.max(4,Math.floor(t/$1));return e.length>n?e.slice(0,n-1)+`…`:e}function t0(e,t,n,r,i=7){let a=Math.atan2(r-t,n-e),o=e=>`${n-i*Math.cos(a+e)},${r-i*Math.sin(a+e)}`;return`M${n},${r} L${o(.42)} L${o(-.42)} z`}function n0(e){let t=0;return e.map(e=>e.monitor?`var(--spec)`:`var(--lane-${t++%Y1})`)}function r0({trace:e,rows:t,cols:n,color:r,focus:i,cursor:a,hover:o,onSelect:s,onHover:c,onToggleLane:l}){let{lanes:d,steps:f}=e,[p]=(0,u.useState)(()=>matchMedia(`(max-width: 600px)`).matches?H1:V1),m=X1(p),h=Math.max(n.length,1)*p,g=20+t.length*U1+q1+16,_=(0,u.useMemo)(()=>{let e=new Map(n.map((e,t)=>[e,t])),r=new Map(t.map((e,t)=>[e,t]));return{col:t=>t===void 0?void 0:e.get(t),row:e=>e===void 0?void 0:r.get(e)}},[t,n]),v=(0,u.useRef)(null),[y,b]=(0,u.useState)(1),[x,S]=(0,u.useState)(!1),C=(0,u.useRef)(null),w=(0,u.useMemo)(()=>{let e=new Map;for(let t of d)e.set(s0(t.id),(e.get(s0(t.id))??0)+1);return new Set([...e].filter(([,e])=>e>1).map(([e])=>e))},[d]),ee=(0,u.useMemo)(()=>{let e=d.map(e=>e.monitor?0:-1);return t.forEach((t,n)=>{let r=f[t];r.kind===`create`&&r.to!==void 0&&e[r.to]<0&&(e[r.to]=n),r.lane!==void 0&&e[r.lane]<0&&(e[r.lane]=n)}),e.map(e=>Math.max(e,0))},[d,f,t]),T=(0,u.useCallback)(()=>{let e=v.current;return e?Q1((e.clientWidth-4)/h):1},[h]),E=(0,u.useRef)(y),D=(0,u.useCallback)((e,t,n)=>{let r=v.current;if(!r)return;let i=E.current,a=Q1(e),o=t??r.clientWidth/2,s=n??r.clientHeight/2,c=C.current,l=c?c.cx*i-c.sx:r.scrollLeft,u=c?c.cy*i+G1*i-c.sy:r.scrollTop;C.current={cx:(l+o)/i,cy:(u+s-G1*i)/i,sx:o,sy:s},E.current=a,b(a)},[]);(0,u.useLayoutEffect)(()=>{let e=v.current,t=C.current;e&&t&&(C.current=null,e.scrollLeft=t.cx*y-t.sx,e.scrollTop=t.cy*y+G1*y-t.sy)},[y]),(0,u.useLayoutEffect)(()=>{E.current=1,b(1)},[e,T]),(0,u.useEffect)(()=>{let e=v.current;if(!e)return;let t=t=>{if(!t.ctrlKey&&!t.metaKey)return;t.preventDefault();let n=e.getBoundingClientRect(),r=Math.exp(-Math.max(-50,Math.min(50,t.deltaY))*.006);D(E.current*r,t.clientX-n.left,t.clientY-n.top)};return e.addEventListener(`wheel`,t,{passive:!1}),()=>e.removeEventListener(`wheel`,t)},[D]);let O=(0,u.useRef)(new Map),te=(0,u.useRef)(null),ne=()=>{let[e,t]=[...O.current.values()];return Math.hypot(e.x-t.x,e.y-t.y)},re=e=>{e.pointerType===`touch`&&(O.current.set(e.pointerId,{x:e.clientX,y:e.clientY}),O.current.size===2&&(te.current={d:ne(),z:E.current}))},ie=e=>{if(!O.current.has(e.pointerId))return;O.current.set(e.pointerId,{x:e.clientX,y:e.clientY});let t=te.current,n=v.current;if(!t||O.current.size!==2||!n)return;let[r,i]=[...O.current.values()],a=n.getBoundingClientRect();D(t.z*(ne()/t.d),(r.x+i.x)/2-a.left,(r.y+i.y)/2-a.top)},ae=e=>{O.current.delete(e.pointerId),O.current.size<2&&(te.current=null)};return(0,u.useEffect)(()=>{let e=v.current;if(!e)return;let t=_.row(a);if(t===void 0)return;let n=G1*E.current,r=n+(Z1(t)-U1)*E.current,i=n+(Z1(t)+U1)*E.current;r<e.scrollTop+n?e.scrollTop=r-n:i>e.scrollTop+e.clientHeight-q1&&(e.scrollTop=i-e.clientHeight+q1);let o=f[a];if(!o)return;let s=[o.lane,o.to,o.peer===void 0?void 0:f[o.peer]?.lane].map(_.col).filter(e=>e!==void 0);if(!s.length)return;let c=E.current,l=Math.min(...s)*p*c,u=(Math.max(...s)+1)*p*c;if(o.kind===`error`){let e=a0(o.label,X1(p)(s[0]),h);l=(e.left-8)*c,u=(e.left+e.w+8)*c}u-l>e.clientWidth?e.scrollLeft=(l+u)/2-e.clientWidth/2:l<e.scrollLeft?e.scrollLeft=l:u>e.scrollLeft+e.clientWidth&&(e.scrollLeft=u-e.clientWidth)},[a,f,p,h,_]),(0,Q.jsxs)(`div`,{className:`seq-wrap`,children:[(0,Q.jsxs)(`div`,{className:`seq`,ref:v,onPointerDown:re,onPointerMove:ie,onPointerUp:ae,onPointerCancel:ae,children:[(0,Q.jsx)(`svg`,{className:`seq-head`,width:h*y,height:G1*y,viewBox:`0 0 ${h} ${G1}`,role:`presentation`,children:n.map((e,t)=>{let n=d[e];return(0,Q.jsxs)(`g`,{className:i.has(e)?`lane focused`:`lane`,transform:`translate(${m(t)},${G1/2})`,style:{"--c":r[e]},onClick:()=>l(e),children:[(0,Q.jsx)(`rect`,{x:-p/2+4,y:-15,width:p-8,height:30,rx:15,className:n.monitor?`lane-head monitor`:`lane-head`}),(0,Q.jsx)(c0,{id:n.id,monitor:n.monitor,w:p,showId:w.has(s0(n.id)),focused:i.has(e)})]},n.id)})}),(0,Q.jsxs)(`svg`,{width:h*y,height:g*y,viewBox:`0 0 ${h} ${g}`,className:`seq-body`,children:[n.map((e,t)=>(0,Q.jsx)(`line`,{x1:m(t),x2:m(t),y1:Z1(ee[e])-U1/2,y2:g,className:d[e].monitor?`lifeline monitor`:`lifeline`,style:{"--c":r[e]}},d[e].id)),t.map(e=>(0,Q.jsx)(i0,{i:e,s:f[e],W:p,width:h,cursor:a,hover:o===e,color:r,layout:_,onSelect:s,onHover:c},e))]})]}),x&&(0,Q.jsx)(u0,{onClose:()=>S(!1)}),(0,Q.jsxs)(`div`,{className:`zoom-controls`,role:`group`,"aria-label":`Zoom`,children:[(0,Q.jsx)(`button`,{className:`key-toggle`,onClick:()=>S(!x),"aria-expanded":x,children:`Key`}),(0,Q.jsx)(`button`,{onClick:()=>D(y/1.25),"aria-label":`Zoom out`,disabled:y<=K1,children:`−`}),(0,Q.jsx)(`button`,{className:`zoom-level`,onClick:()=>D(y===1?T():1),title:`Toggle 100% / fit width`,children:y===1?`Fit`:`${Math.round(y*100)}%`}),(0,Q.jsx)(`button`,{onClick:()=>D(y*1.25),"aria-label":`Zoom in`,disabled:y>=J1,children:`+`})]})]})}function i0({i:e,s:t,W:n,width:r,cursor:i,hover:a,color:o,layout:s,onSelect:c,onHover:l}){let u=X1(n),d=e=>u(s.col(e)??0),f=Z1(s.row(e)??0),p=e>i,m=e===i,h=t.peer!==void 0&&t.peer===i,g=[`row`,p&&`future`,(m||h)&&`selected`,a&&`hover`,`k-${t.kind}`].filter(Boolean).join(` `),_=t.lane===void 0?0:d(t.lane),v=t.lane===void 0?`var(--fg)`:o[t.lane],y=null;switch(t.kind){case`create`:if(t.lane!==void 0&&t.to!==void 0&&t.lane!==t.to){let e=d(t.to),n=e+(e>_?-6:6);y=(0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`line`,{x1:_,y1:f,x2:n,y2:f,className:`msg create`}),(0,Q.jsx)(`path`,{d:t0(_,f,n,f),className:`arrowhead create`}),(0,Q.jsx)(`text`,{x:(_+e)/2,y:f-5,textAnchor:`middle`,className:`msg-label muted`,children:`new`})]})}else t.to!==void 0&&(y=(0,Q.jsx)(`circle`,{cx:d(t.to),cy:f,r:4,className:`dot`,style:{fill:o[t.to]}}));break;case`send`:{if(t.lane===void 0||t.to===void 0)break;let e=d(t.to),n=s.row(t.peer),r=n===void 0?f:Z1(n),i=e>=_?1:-1;y=t.to===t.lane?(0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`path`,{d:`M${_},${f} h18 a8,8 0 0 1 8,8 V${r-8} a8,8 0 0 1 -8,8 h-12`,className:`msg`,fill:`none`}),(0,Q.jsx)(`path`,{d:t0(_+18,r,_+6,r),className:`arrowhead`}),(0,Q.jsx)(l0,{x:_+32,y:f-4,anchor:`start`,event:t.label,payload:t.payload,max:130})]}):(0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`line`,{x1:_,y1:f,x2:e-i*5,y2:r,className:t.peer===void 0?`msg pending`:`msg`}),(0,Q.jsx)(`path`,{d:t0(_,f,e-i*5,r),className:`arrowhead`}),(0,Q.jsx)(l0,{x:_+i*10,y:f-6,anchor:i>0?`start`:`end`,event:t.label,payload:t.payload,max:Math.max(Math.abs(e-_)-20,90)})]});break}case`dequeue`:y=(0,Q.jsx)(`circle`,{cx:_,cy:f,r:4,className:`dot`});break;case`state`:{let e=Math.min(n-8,18+t.label.length*$1),i=Math.min(Math.max(_,e/2+2),r-e/2-2);y=(0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`rect`,{x:i-e/2,y:f-10,width:e,height:20,rx:10,className:t.hot?`state hot`:`state`}),(0,Q.jsx)(`text`,{x:i,y:f,dy:`0.35em`,textAnchor:`middle`,className:`state-label`,children:e0(t.label,n-16)})]});break}case`monitor`:{let e=t.to===void 0?void 0:d(t.to);y=(0,Q.jsxs)(Q.Fragment,{children:[e!==void 0&&(0,Q.jsx)(`line`,{x1:e,y1:f,x2:_,y2:f,className:`observe`}),(0,Q.jsx)(`rect`,{x:_-5,y:f-5,width:10,height:10,rx:2,transform:`rotate(45 ${_} ${f})`,className:`diamond`}),(0,Q.jsx)(`text`,{x:_+11,y:f-6,className:`msg-label`,children:e0(t.label,n-20)})]});break}case`announce`:case`raise`:case`halt`:case`note`:y=(0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`rect`,{x:_-4,y:f-4,width:8,height:8,rx:2,className:`dot`}),(0,Q.jsx)(`text`,{x:_+9,y:f,dy:`0.35em`,className:`note-label`,children:e0(t.label,n-20)})]});break;case`print`:y=(0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`rect`,{x:6,y:f-9,width:Math.min(r-12,8+e0(`print: ${t.label}`,r-20).length*$1),height:18,rx:4,className:`label-bg`}),(0,Q.jsx)(`text`,{x:10,y:f,dy:`0.35em`,className:`print-label`,children:e0(`print: ${t.label}`,r-20)})]});break;case`error`:{let{left:e,w:n}=a0(t.label,t.lane===void 0?void 0:_,r);y=(0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`rect`,{x:e,y:f-12,width:n,height:24,rx:12,className:`error-bar`}),(0,Q.jsx)(`text`,{x:e+12,y:f,dy:`0.35em`,className:`error-label`,children:o0(t.label)})]});break}}return(0,Q.jsxs)(`g`,{className:g,"data-row":e,onClick:()=>c(e),onMouseEnter:()=>l(e),onMouseLeave:()=>l(void 0),style:{"--c":v},children:[(0,Q.jsx)(`rect`,{x:0,y:f-U1/2,width:r,height:U1,className:`row-hit`}),m&&(0,Q.jsx)(`rect`,{x:0,y:f-U1/2+3,width:3,height:24,rx:1.5,className:`row-cursor`}),(0,Q.jsx)(`title`,{children:t.log}),y]})}function a0(e,t,n){let r=Math.min(n-8,24+o0(e).length*7.8);return{left:Math.max(4,Math.min(t===void 0?4:t-16,n-r-4)),w:r}}function o0(e){return`✕ ${(/^([^:.]+)/.exec(e)?.[1]??e).trim()}`}var s0=e=>e.replace(/\(\d+\)$/,``);function c0({id:e,monitor:t,w:n,showId:r,focused:i}){let a=/^(.*?)(\(\d+\))?$/.exec(e),o=r?a[2]??``:``,s=n-14,c=(a[1].length+o.length)*$1,l=Math.max(.82,Math.min(1,s/c));return(0,Q.jsxs)(`text`,{textAnchor:`middle`,dy:`0.35em`,className:`lane-label`,style:l<1?{fontSize:`${(12*l).toFixed(1)}px`}:void 0,children:[(0,Q.jsx)(`title`,{children:`${t?`spec ${e}`:e} (${i?`click to stop focusing`:`click to show only its steps`})`}),e0(a[1],s/l-o.length*$1),o&&(0,Q.jsx)(`tspan`,{className:`lane-id`,children:o})]})}function l0({x:e,y:t,anchor:n,event:r,payload:i,max:a}){let o=e0(r,a),s=a-o.length*$1-6,c=i!==void 0&&s>30?e0(N1(i),s):``,l=(o.length+(c?c.length+1:0))*$1+8,u=n===`middle`?e-l/2:n===`end`?e-l+4:e-4;return(0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`rect`,{x:u,y:t-11,width:l,height:15,rx:4,className:`label-bg`}),(0,Q.jsxs)(`text`,{x:e,y:t,textAnchor:n,className:`msg-label`,children:[(0,Q.jsx)(`tspan`,{className:`ev`,children:o}),c&&(0,Q.jsxs)(`tspan`,{className:`payload`,children:[` `,c]})]})]})}function u0({onClose:e}){let t=(e,t)=>(0,Q.jsxs)(`li`,{children:[(0,Q.jsx)(`svg`,{width:`40`,height:`18`,viewBox:`0 0 40 18`,"aria-hidden":`true`,children:e}),(0,Q.jsx)(`span`,{children:t})]});return(0,Q.jsxs)(`div`,{className:`legend`,role:`dialog`,"aria-label":`Diagram key`,children:[(0,Q.jsxs)(`div`,{className:`legend-head`,children:[(0,Q.jsx)(`strong`,{children:`Key`}),(0,Q.jsx)(`button`,{className:`ghost`,onClick:e,"aria-label":`Close key`,children:`✕`})]}),(0,Q.jsxs)(`ul`,{children:[t((0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`line`,{x1:`4`,y1:`9`,x2:`30`,y2:`9`,className:`msg`,style:{"--c":`var(--lane-0)`}}),(0,Q.jsx)(`path`,{d:t0(4,9,34,9),className:`arrowhead`,style:{"--c":`var(--lane-0)`}})]}),`Message, in the sender's color; it ends where the receiver handles it`),t((0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`line`,{x1:`4`,y1:`9`,x2:`30`,y2:`9`,className:`msg pending`,style:{"--c":`var(--lane-0)`}}),(0,Q.jsx)(`path`,{d:t0(4,9,34,9),className:`arrowhead`,style:{"--c":`var(--lane-0)`}})]}),`Sent but never handled`),t((0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`line`,{x1:`4`,y1:`9`,x2:`30`,y2:`9`,className:`msg create`}),(0,Q.jsx)(`path`,{d:t0(4,9,34,9),className:`arrowhead create`})]}),`Created a machine`),t((0,Q.jsx)(`rect`,{x:`4`,y:`2`,width:`32`,height:`14`,rx:`7`,className:`state`,style:{"--c":`var(--lane-1)`}}),`Entered a state`),t((0,Q.jsx)(`rect`,{x:`4`,y:`2`,width:`32`,height:`14`,rx:`7`,className:`state hot`}),`Spec in a hot state (must leave it eventually)`),t((0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsx)(`line`,{x1:`4`,y1:`9`,x2:`26`,y2:`9`,className:`observe`}),(0,Q.jsx)(`rect`,{x:`26`,y:`4`,width:`10`,height:`10`,rx:`2`,transform:`rotate(45 31 9)`,className:`diamond`})]}),`Spec observed an event`),t((0,Q.jsx)(`rect`,{x:`4`,y:`3`,width:`32`,height:`12`,rx:`6`,className:`error-bar`}),`Where the bug was detected`),t((0,Q.jsx)(`rect`,{x:`4`,y:`2`,width:`32`,height:`14`,rx:`7`,className:`lane-head`,style:{"--c":`var(--lane-0)`}}),`Tap a machine's name to show only its steps`)]})]})}var d0=/([\w./-]+\.p):(\d+):(\d+)/;function f0({json:e,view:t,model:n,stale:r,onViewChange:i,onOpenLocation:a}){let o=(0,u.useMemo)(()=>M1(e),[e]),s=(0,u.useMemo)(()=>n0(o.lanes),[o]),[c,l]=(0,u.useState)(o.steps.length-1),[d,f]=(0,u.useState)(!1),[p,m]=(0,u.useState)(!1),[h,g]=(0,u.useState)(!1),[_,v]=(0,u.useState)(new Set),[y,b]=(0,u.useState)(),{rows:x,cols:S}=(0,u.useMemo)(()=>B1(o,_),[o,_]),C=(0,u.useMemo)(()=>t===`messages`?x.filter(e=>!o.steps[e].inspection):t===`diagram`?x.filter(e=>!o.steps[e].inspection||o.steps[e].inspection?.write):x,[x,o,t]),w=C.indexOf(c),ee=C.length-1;(0,u.useEffect)(()=>{l(o.steps.length-1),g(!1),v(new Set)},[o]),(0,u.useEffect)(()=>{if(w>=0||!C.length)return;let e=C.filter(e=>e<c);l(e.length?e[e.length-1]:C[0])},[w,C,c]),(0,u.useEffect)(()=>{if(!h)return;if(w>=ee){g(!1);return}let e=setTimeout(()=>l(C[Math.min(w+1,ee)]),1100);return()=>clearTimeout(e)},[h,w,ee,C]);let T=e=>{e!==void 0&&(g(!1),l(e))},E=e=>T(C[Math.max(0,Math.min(e,ee))]),D=e=>v(t=>{let n=new Set(t);return n.has(e)?n.delete(e):n.add(e),n}),O=o.steps[c],te=O?.inspection?.source??o.steps.slice(0,c).reverse().find(e=>O?.lane!==void 0&&e.lane===O.lane&&e.inspection)?.inspection?.source;(0,u.useEffect)(()=>{p&&te&&!r&&a(te.file,te.line,!1)},[p,te,r,a]);let ne=o.error?d0.exec(o.error):null,re=[...o.steps].reverse().find(e=>e.inspection&&/^assert\b/.test(e.inspection.source.text.trimStart()))?.inspection?.source,ie=ne?{file:ne[1],line:Number(ne[2])}:re,ae=ie?n?.machines.flatMap(e=>e.rules).find(e=>e.source.line===ie.line&&(e.source.file===ie.file||ie.file.endsWith(`/`+e.source.file))):void 0,oe=(0,Q.jsxs)(`div`,{className:`trace-controls`,children:[(0,Q.jsx)(`button`,{onClick:()=>E(0),title:`First step`,"aria-label":`First step`,className:`jump`,children:(0,Q.jsx)(p0,{back:!0,end:!0})}),(0,Q.jsx)(`button`,{onClick:()=>E(w-1),title:`Previous step`,"aria-label":`Previous step`,children:(0,Q.jsx)(p0,{back:!0})}),(0,Q.jsx)(`button`,{className:`primary`,onClick:()=>{!h&&w>=ee&&l(C[0]),g(!h)},title:h?`Pause`:`Play`,children:h?`Pause`:`Play`}),(0,Q.jsx)(`button`,{onClick:()=>E(w+1),title:`Next step`,"aria-label":`Next step`,children:(0,Q.jsx)(p0,{})}),(0,Q.jsx)(`button`,{onClick:()=>E(ee),title:`Last step`,"aria-label":`Last step`,className:`jump`,children:(0,Q.jsx)(p0,{end:!0})}),(0,Q.jsx)(`input`,{type:`range`,min:0,max:Math.max(ee,0),value:Math.max(w,0),onChange:e=>E(Number(e.target.value)),"aria-label":`Step`}),(0,Q.jsxs)(`span`,{className:`muted`,children:[w+1,`/`,C.length]})]});return(0,Q.jsxs)(`div`,{className:`trace`,children:[r&&(0,Q.jsx)(`div`,{className:`stale-trace`,role:`status`,children:`Source or test changed. This is the previous execution. Check again to replay your edits; source links are paused.`}),(o.error||ae)&&(0,Q.jsxs)(`div`,{className:`replay-verdict ${o.error?``:`passed`}`,children:[(0,Q.jsxs)(`span`,{className:`verdict-label`,children:[(0,Q.jsx)(T1,{name:`rule`}),` `,o.error?ae?`Rule violated`:`Check failed`:`Rule checked`]}),ae&&(0,Q.jsx)(`code`,{className:`checked-rule`,children:ae.condition}),(0,Q.jsx)(`strong`,{children:o.error?o.error.replace(/^Assertion Failed:\s*[^\s]+\.p:\d+:\d+\s*/,``):`No failure in this recording`}),ie&&(0,Q.jsxs)(`button`,{className:`link`,disabled:r,onClick:()=>a(ie.file,ie.line),children:[ae?`Open assertion`:`Open source`,` · `,ie.file,`:`,ie.line]})]}),i?(0,Q.jsxs)(`div`,{className:`trace-toolbar`,children:[(0,Q.jsxs)(`div`,{className:`view-switch`,role:`group`,"aria-label":`Execution view`,children:[(0,Q.jsxs)(`button`,{"aria-pressed":t===`diagram`,onClick:()=>i(`diagram`),title:`Step through the execution with each actor's state`,children:[(0,Q.jsx)(T1,{name:`replay`}),`Replay`]}),(0,Q.jsxs)(`button`,{"aria-pressed":t===`messages`,onClick:()=>i(`messages`),title:`The same execution as a sequence diagram of messages between actors`,children:[(0,Q.jsx)(T1,{name:`message`}),`Sequence diagram`]})]}),oe,(0,Q.jsxs)(`label`,{className:`follow-source`,children:[(0,Q.jsx)(`input`,{type:`checkbox`,checked:p,disabled:r,onChange:e=>m(e.target.checked)}),`Follow source`]})]}):(0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsxs)(`div`,{className:`replay-tools`,children:[(0,Q.jsxs)(`div`,{className:`replay-section-label`,children:[(0,Q.jsx)(T1,{name:t===`messages`?`message`:`replay`}),t===`messages`?`Sequence diagram`:`Replay execution`]}),(0,Q.jsxs)(`label`,{className:`follow-source`,children:[(0,Q.jsx)(`input`,{type:`checkbox`,checked:p,disabled:r,onChange:e=>m(e.target.checked)}),`Follow source`]})]}),oe]}),_.size>0&&(0,Q.jsxs)(`div`,{className:`trace-focus`,children:[(0,Q.jsx)(`span`,{className:`muted`,children:`Only steps of`}),[..._].map(e=>(0,Q.jsxs)(`button`,{className:`chip`,style:{"--c":s[e]},onClick:()=>D(e),"aria-label":`Stop focusing ${o.lanes[e].id}`,children:[(0,Q.jsx)(`span`,{className:`chip-name`,children:o.lanes[e].id}),` `,(0,Q.jsx)(`span`,{"aria-hidden":`true`,children:`✕`})]},e)),(0,Q.jsx)(`button`,{className:`link`,onClick:()=>v(new Set),children:`Show all`})]}),t===`diagram`?(0,Q.jsxs)(`div`,{className:`notebook-workspace`,children:[(0,Q.jsx)(j1,{trace:o,cursor:c,rows:C,stale:r,onSelect:T,onOpen:e=>{r||a(e.file,e.line)}}),n&&(0,Q.jsxs)(`details`,{className:`notebook-map`,open:d,onToggle:e=>f(e.currentTarget.open),children:[(0,Q.jsxs)(`summary`,{children:[(0,Q.jsx)(T1,{name:`model`}),` State machines `,(0,Q.jsx)(`span`,{children:`See this step on the system map`})]}),d&&(0,Q.jsx)(R1,{replayControls:oe,model:n,trace:o,cursor:c,readOnly:r,onOpen:e=>{r||a(e.file,e.line)}})]})]}):(0,Q.jsx)(Q.Fragment,{children:(0,Q.jsx)(`div`,{className:`trace-main`,children:(0,Q.jsx)(r0,{trace:o,rows:C,cols:S,color:s,focus:_,cursor:c,hover:y,onSelect:T,onHover:b,onToggleLane:D})})})]})}function p0({back:e=!1,end:t=!1}){return(0,Q.jsxs)(`svg`,{width:`14`,height:`14`,viewBox:`0 0 16 16`,"aria-hidden":`true`,style:{display:`block`,margin:`auto`,transform:e?`rotate(180deg)`:void 0},children:[(0,Q.jsx)(`path`,{d:`M4 3 L11 8 L4 13 Z`,fill:`currentColor`}),t&&(0,Q.jsx)(`path`,{d:`M13 3 V13`,stroke:`currentColor`,strokeWidth:`1.5`})]})}function m0({schedules:e,bug:t,downloads:n,status:r,...i}){let[a,o]=(0,u.useState)(`result`);(0,u.useEffect)(()=>o(`result`),[i.json,e]);let s=e?.samples.find(e=>String(e.number)===a);return(0,Q.jsxs)(`div`,{className:`schedule-explorer`,children:[!e&&r,e&&(0,Q.jsxs)(`div`,{className:`schedule-browser`,children:[r,(0,Q.jsxs)(`label`,{children:[`Execution `,(0,Q.jsxs)(`select`,{"aria-label":`Execution`,value:a,onChange:e=>o(e.target.value),children:[(0,Q.jsx)(`option`,{value:`result`,children:t?`Failure`:`First recorded execution`}),e.samples.filter(e=>e.trace!==i.json).map(e=>(0,Q.jsxs)(`option`,{value:e.number,children:[`#`,e.number,` · `,e.outcome===`completed`?`Completed, no failure`:e.outcome===`bounded`?`Step limit reached`:`Failed`,` · `,e.steps,` choices`]},e.number))]})]}),(0,Q.jsxs)(`details`,{className:`run-details`,children:[(0,Q.jsx)(`summary`,{children:`Run details`}),(0,Q.jsxs)(`div`,{className:`run-details-body`,children:[(0,Q.jsxs)(`strong`,{children:[e.total.toLocaleString(),` schedules explored · `,e.bugs.toLocaleString(),` failed`]}),(0,Q.jsxs)(`p`,{children:[e.samples.length,` early recordings retained.`]}),(0,Q.jsx)(`p`,{children:`At each scheduling point the checker chooses an enabled actor or a model choice, then checks assertions and progress rules as execution proceeds. Another schedule can deliver the same messages in a different order.`}),(0,Q.jsxs)(`p`,{children:[`Replay retains completed or step-limited executions from the first `,e.limit,` schedules, plus the reported failure. Recordings are also limited to 2,000 choices per execution and 4 MB in total. Search prefixes can stop when they reach an already explored state and are not retained here. A run without a failure is evidence within the configured bounds, not a proof that every possible execution is safe.`]}),n]})]})]}),(0,u.createElement)(f0,{...i,key:s?.trace??i.json,json:s?.trace??i.json})]})}function h0({model:e,testCase:t,pending:n,onOpen:r}){if(!e)return(0,Q.jsxs)(`div`,{className:`model-overview`,children:[(0,Q.jsxs)(`h2`,{children:[(0,Q.jsx)(T1,{name:`model`}),` State machines`]}),(0,Q.jsx)(`p`,{children:n?`Reading your model…`:`Fix the source errors to update the diagrams.`})]});let i=e.tests.find(e=>e.name===t);return(0,Q.jsxs)(`div`,{className:`model-overview`,children:[(0,Q.jsxs)(`div`,{className:`model-heading`,children:[(0,Q.jsxs)(`h2`,{children:[(0,Q.jsx)(T1,{name:`model`}),` State machines`]}),(0,Q.jsx)(`span`,{className:`model-hint`,children:`From your current code`})]}),(0,Q.jsx)(R1,{model:e,onOpen:r}),(0,Q.jsxs)(`details`,{className:`model-reference`,children:[(0,Q.jsx)(`summary`,{children:`Test and assertions`}),i&&(0,Q.jsxs)(`section`,{className:`test-brief`,children:[(0,Q.jsx)(`button`,{className:`link`,onClick:()=>r(i.source),children:(0,Q.jsx)(`strong`,{children:i.name})}),(0,Q.jsxs)(`p`,{children:[`Starts with `,i.main,`.`]}),(0,Q.jsx)(`pre`,{children:i.composition})]}),(0,Q.jsx)(`div`,{className:`model-rules`,children:e.machines.flatMap(e=>e.rules.map((t,n)=>(0,Q.jsxs)(`button`,{onClick:()=>r(t.source),children:[(0,Q.jsx)(`span`,{children:e.name}),(0,Q.jsx)(`code`,{children:t.condition})]},`${e.name}-${n}`)))}),(0,Q.jsx)(`p`,{className:`model-hint`,children:`The test chooses which declarations participate. Diagrams show control flow in the source; conditions still apply.`})]})]})}function g0({size:e=34}){return(0,Q.jsx)(`svg`,{className:`pea-mark`,width:e,height:e*96/132,viewBox:`0 -12 132 96`,"aria-hidden":`true`,children:(0,Q.jsxs)(`g`,{transform:`rotate(-18 64 36)`,children:[(0,Q.jsx)(`path`,{d:`M119 34 Q129 27 126 16`,fill:`none`,stroke:`var(--pod)`,strokeWidth:`5`,strokeLinecap:`round`}),(0,Q.jsx)(`path`,{d:`M8 36 A72 72 0 0 1 120 36 A72 72 0 0 1 8 36 Z`,fill:`var(--pod)`}),(0,Q.jsx)(`circle`,{cx:`41`,cy:`36`,r:`9`,fill:`var(--pea)`}),(0,Q.jsx)(`circle`,{cx:`64`,cy:`36`,r:`11`,fill:`var(--pea)`}),(0,Q.jsx)(`circle`,{cx:`87`,cy:`36`,r:`9.5`,fill:`var(--pea)`}),(0,Q.jsxs)(`g`,{fill:`#fff`,fillOpacity:`0.85`,children:[(0,Q.jsx)(`circle`,{cx:`38.8`,cy:`31.8`,r:`2.7`}),(0,Q.jsx)(`circle`,{cx:`61.4`,cy:`30.8`,r:`3.3`}),(0,Q.jsx)(`circle`,{cx:`84.7`,cy:`31.5`,r:`2.85`})]})]})})}function _0(){return(0,Q.jsxs)(`span`,{className:`logo`,children:[(0,Q.jsx)(g0,{}),(0,Q.jsxs)(`span`,{className:`wordmark`,children:[`snap`,(0,Q.jsx)(`span`,{children:`pea`})]})]})}var v0=/([\w./-]+\.p):(\d+)(?::(\d+))?/g,y0=`Type a snappea command and press Enter. The project's files are in the working folder.
  tests                  list test cases
  check <test>           check one test case
  check <test> --seed 7  check with a fixed seed
  replay <schedule>      re-run a bug, e.g. the path Check printed
  --help                 every command and option
Also: ls, cat <file>, clear. ↑/↓ recall earlier commands.`;function b0({entries:e,busy:t,onCommand:n,onStop:r,onOpenLocation:i}){let[a,o]=(0,u.useState)(``),s=(0,u.useRef)([]),[c,l]=(0,u.useState)(-1),d=(0,u.useRef)(null),f=(0,u.useRef)(null);(0,u.useEffect)(()=>{matchMedia(`(hover: hover)`).matches&&f.current?.focus({preventScroll:!0})},[]),(0,u.useEffect)(()=>{let e=d.current;e&&(e.scrollTop=e.scrollHeight)},[e,t]);let p=()=>{let e=a.trim();o(``),l(-1),e&&(s.current[s.current.length-1]!==e&&s.current.push(e),n(e))},m=e=>{let t=s.current;if(!t.length)return;let n=c===-1?e<0?t.length-1:-1:c+e;n>=t.length||n<0?(l(-1),o(``)):(l(n),o(t[n]))};return(0,Q.jsxs)(`div`,{className:`console-pane`,onClick:()=>{getSelection()?.toString()||f.current?.focus({preventScroll:!0})},children:[(0,Q.jsxs)(`div`,{className:`console`,ref:d,role:`log`,"aria-label":`Console output`,children:[e.length===0&&(0,Q.jsx)(`div`,{className:`line cmd`,children:`Run Check, or type a command below. Type help for examples.`}),e.map(e=>(0,Q.jsx)(`div`,{className:`console-entry`,children:e.text.split(`
`).map((e,t)=>(0,Q.jsx)(x0,{line:e,onOpenLocation:i},t))},e.id)),t&&(0,Q.jsx)(`div`,{className:`line cmd`,children:`Running…`})]}),(0,Q.jsxs)(`form`,{className:`console-input`,onSubmit:e=>{e.preventDefault(),t||p()},children:[(0,Q.jsx)(`span`,{className:`prompt`,"aria-hidden":`true`,children:`$ snappea`}),(0,Q.jsx)(`input`,{ref:f,value:a,onChange:e=>o(e.target.value),onKeyDown:e=>{e.key===`ArrowUp`?(e.preventDefault(),m(-1)):e.key===`ArrowDown`?(e.preventDefault(),m(1)):e.key===`c`&&e.ctrlKey&&t&&(e.preventDefault(),r())},placeholder:t?`Running… (Ctrl+C to stop)`:`Type a command, or help`,"aria-label":`Console command`,spellCheck:!1,autoCapitalize:`off`,autoCorrect:`off`,autoComplete:`off`,enterKeyHint:`go`}),t&&(0,Q.jsx)(`button`,{type:`button`,className:`ghost stop`,onClick:r,children:`Stop`})]})]})}function x0({line:e,onOpenLocation:t}){let n=/^FAIL\s|\bfailed in\b|^error\b|Error|Assertion Failed|\bbug found\b|found a bug|Found [1-9]/i.test(e)?`line bad`:/^ok\s|\bpassed in\b|Found 0 bug/.test(e)?`line good`:e.startsWith(`$ `)?`line cmd`:`line`,r=[],i=0;for(let n of e.matchAll(v0)){r.push(e.slice(i,n.index));let[a,o,s]=n;r.push((0,Q.jsx)(`button`,{className:`loc`,onClick:()=>t(o,Number(s)),children:a},n.index)),i=(n.index??0)+a.length}return r.push(e.slice(i)),(0,Q.jsx)(`div`,{className:n,children:r})}function S0(e){let t=[];for(let n of e.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g))t.push(n[1]??n[2]??n[3]);return t}var C0=()=>Math.floor(Math.random()*1e6),w0=e=>e.split(/\s+/).filter(Boolean),T0=`https://github.com/crowecawcaw/snappea`,E0=`(max-width: 900px)`,D0=500,O0={files:`Files`,model:`Model`,test:`Test`,console:`Console`},k0={files:`code`,model:`model`,test:`check`,console:`console`},A0=`playground.split`,j0=.03;function M0(){try{let e=Number(localStorage.getItem(A0));return e>=.2&&e<=.8?e:.5}catch{return .5}}function N0(){let e=(0,u.useMemo)(()=>new C1,[]),[t,r]=(0,u.useState)(p[0]),[i,c]=(0,u.useState)({}),[l,d]=(0,u.useState)(``),[f,h]=(0,u.useState)([]),[v,y]=(0,u.useState)(p[0].testCase),[b,x]=(0,u.useState)(`low`),[S,C]=(0,u.useState)(C0),[w,ee]=(0,u.useState)(!1),[T,E]=(0,u.useState)(``),[D,ne]=(0,u.useState)(!1),[re,ie]=(0,u.useState)([]),[ae,oe]=(0,u.useState)(),[se,ce]=(0,u.useState)(``),[le,ue]=(0,u.useState)(``),[de,fe]=(0,u.useState)(),pe=JSON.stringify(i),k=(0,u.useMemo)(()=>t===m?void 0:_(t),[t]),me=k&&(Object.keys(k).length!==Object.keys(i).length||Object.entries(k).some(([e,t])=>i[e]!==t)),[he,ge]=(0,u.useState)(),[A,_e]=(0,u.useState)(!1),[j,ve]=(0,u.useState)(),[ye,be]=(0,u.useState)(),[xe,Se]=(0,u.useState)(),[Ce,we]=(0,u.useState)(()=>matchMedia(E0).matches),[M,Te]=(0,u.useState)(()=>matchMedia(E0).matches?`files`:`model`),[Ee,De]=(0,u.useState)(`replay`),[N,Oe]=(0,u.useState)(M0),ke=(0,u.useRef)(null),[Ae,je]=(0,u.useState)([]),Me=(0,u.useRef)(0),[Ne,Pe]=(0,u.useState)(!1),Fe=(0,u.useCallback)(e=>je(t=>[...t,{id:++Me.current,text:e}]),[]),[Ie,P]=(0,u.useState)(),[Le,Re]=(0,u.useState)(!1),F=(0,u.useRef)(!1),[ze,Be]=(0,u.useState)(!1),[Ve,He]=(0,u.useState)(!1),Ue=(0,u.useRef)(null),[We,Ge]=(0,u.useState)(!1),[Ke,qe]=(0,u.useState)(!1),[Je,Ye]=(0,u.useState)(!1),Xe=(0,u.useRef)(0),Ze=(0,u.useRef)(null),Qe=(0,u.useCallback)((e,t,n)=>{r(e),c(t.files),d(t.files[t.open]===void 0?g(Object.keys(t.files))[0]??``:t.open),y(t.testCase??e.testCase),x(t.effort??`low`),E(t.extraArgs??e.extraArgs??``),ne(t.strict??!1),ve(void 0),be(void 0),ie([]),oe(void 0),ce(``),Te(matchMedia(E0).matches?`files`:`model`),F.current=n},[]),$e=(0,u.useCallback)((e,t=e.open)=>Qe(e,{demo:e.id,files:_(e),open:t},!1),[Qe]),et=(0,u.useCallback)(()=>{let e=n();if(e)try{let t=o(e);Qe(p.find(e=>e.id===t.demo)??m,t,!0);return}catch{alert(`This link's project couldn't be read; it may have been cut off. Opening a demo instead.`)}let t=new URLSearchParams(location.search),r=p.find(e=>e.id===t.get(`demo`))??p[0];$e(r,t.get(`file`)??r.open)},[$e,Qe]);(0,u.useEffect)(()=>{let e=Ue.current;if(!e)return;let t=()=>He(e.scrollHeight>e.clientHeight+1);t();let n=new ResizeObserver(t);return n.observe(e),()=>n.disconnect()},[t]),(0,u.useEffect)(()=>{let e=matchMedia(E0),t=()=>{we(e.matches),e.matches||Te(e=>e===`files`?`model`:e)};return e.addEventListener(`change`,t),()=>e.removeEventListener(`change`,t)},[]),(0,u.useEffect)(()=>{et(),Re(!0);let e=()=>{n()&&et()};return addEventListener(`hashchange`,e),()=>removeEventListener(`hashchange`,e)},[et]),(0,u.useEffect)(()=>{if(!Le)return;let e=setTimeout(()=>{let e={demo:t===m?void 0:t.id,files:i,open:l,testCase:v,effort:b,extraArgs:T||void 0,strict:D||void 0},{url:n,tooBig:r}=a(e,F.current);qe(r),n!==location.search+location.hash&&history.replaceState(null,``,n)},D0);return()=>clearTimeout(e)},[Le,t,i,l,v,b,T,D]),(0,u.useEffect)(()=>{if(!Le||Object.keys(i).length===0)return;let t=!1,n=setTimeout(async()=>{try{let n=await e.compile(i);if(t)return;ie(n.diagnostics),ge(n.ok),oe(n.model),ce(JSON.stringify(i)),n.ok&&(h(n.tests),y(e=>n.tests.includes(e)?e:n.tests[0]??``))}catch{}},400);return()=>{t=!0,clearTimeout(n)}},[i,Le,e]);let tt=(0,u.useCallback)(async()=>{if(A||!v)return;let t=w?S:C0();C(t),_e(!0),be(void 0),Se(void 0),Te(`test`);try{let n=await e.compile(i),r=await e.check({files:i,testCase:v,effort:b,seed:t,strict:D,extraArgs:w0(T)},Se);ve(r),ue(JSON.stringify(i)),fe(n.model),r.diagnostics.length&&ie(r.diagnostics),Fe(r.console)}catch(e){let t=String(e.message??e),n=t===`cancelled`?`Stopped.`:`The checker crashed: ${t}`;be(n),ve(void 0),Fe(n)}finally{_e(!1)}},[A,v,w,S,e,i,b,D,T,Fe]),nt=(0,u.useCallback)(async t=>{let n=S0(t);n[0]===`snappea`&&n.shift();let[r,...a]=n;if(r===`clear`)return je([]);let o=`$ snappea ${n.join(` `)}`;if(r!==void 0){if(r===`help`)return Fe(`$ help\n${y0}`);if(r===`ls`)return Fe(`$ ls\n${g(Object.keys(i)).join(`
`)}`);if(r===`cat`){let e=a[0]&&(i[a[0]]===void 0?Object.keys(i).find(e=>e.endsWith(`/`+a[0])):a[0]);return Fe(`$ cat ${a.join(` `)}\n${e?i[e].trimEnd():`cat: ${a[0]??`<file>`}: no such file. Type ls to list files.`}`)}if(A||Ne)return Fe(`${o}\nA check is already running. Stop it first.`);Pe(!0);try{let t=await e.run(i,n);Fe(t.console?`${o}\n${t.console}`:o)}catch(e){let t=String(e.message??e);Fe(`${o}\n${t===`cancelled`?`Stopped.`:`The checker crashed: ${t}`}`)}finally{Pe(!1)}}},[i,Fe,A,Ne,e]),rt=e=>{let t=ke.current?.getBoundingClientRect();if(!t)return;e.preventDefault();let n=e.currentTarget;n.setPointerCapture(e.pointerId),document.body.classList.add(`resizing`);let r=N,i=e=>{let n=(e.clientX-t.left)/t.width;n=Math.min(.8,Math.max(.2,n)),Math.abs(n-.5)<j0&&(n=.5),r=n,Oe(n)},a=()=>{n.removeEventListener(`pointermove`,i),n.removeEventListener(`pointerup`,a),n.removeEventListener(`pointercancel`,a),document.body.classList.remove(`resizing`);try{localStorage.setItem(A0,String(r))}catch{}};n.addEventListener(`pointermove`,i),n.addEventListener(`pointerup`,a),n.addEventListener(`pointercancel`,a)},it=e=>{let t=Math.abs(e-.5)<j0/2?.5:Math.min(.8,Math.max(.2,e));Oe(t);try{localStorage.setItem(A0,String(t))}catch{}},at=(0,u.useCallback)((e,t,n=!0)=>{let r=e.replace(/^\/work\//,``),a=i[r]===void 0?Object.keys(i).find(e=>e.endsWith(`/`+r)||e===r):r;a&&(d(a),P({line:t,nonce:Date.now(),focus:n}),n&&matchMedia(E0).matches&&Te(`files`))},[i]),ot=e=>{(!F.current||confirm(`Discard your edits and load another demo?`))&&$e(p.find(t=>t.id===e))},st=async e=>{let t;try{t=await e}catch(e){alert(`Couldn't open those files: ${e.message??e}`);return}if(F.current&&!confirm(`Discard your edits and open these files?`))return;let n=g(Object.keys(t));Qe(m,{files:t,open:n.find(e=>e.endsWith(`.p`))??n[0]},!0)},ct={onDragEnter:e=>{e.dataTransfer.types.includes(`Files`)&&(e.preventDefault(),Xe.current++,Ye(!0))},onDragOver:e=>{e.dataTransfer.types.includes(`Files`)&&(e.preventDefault(),e.dataTransfer.dropEffect=`copy`)},onDragLeave:()=>{--Xe.current<=0&&(Xe.current=0,Ye(!1))},onDrop:e=>{e.dataTransfer.types.includes(`Files`)&&(e.preventDefault(),Xe.current=0,Ye(!1),st(O(e.dataTransfer)))}},lt=()=>{let e=prompt(`New file name`,`PSrc/NewMachine.p`)?.trim();if(!e)return;let t=e.endsWith(`.p`)||e.includes(`.`)?e:`${e}.p`;i[t]===void 0&&c({...i,[t]:``}),d(t),F.current=!0},ut=(0,u.useMemo)(()=>g(Object.keys(i)),[i]),dt=(0,u.useMemo)(()=>{let e=new Map;for(let t of re)e.set(t.file,(e.get(t.file)??0)+1);return e},[re]),I=!!j&&(le!==pe||j.testCase!==v),ft=A?xe?F0(xe):`Checking…`:ye||(he===!1||j&&!j.ok?`Compile error`:I?`Previous run · source or test changed`:j?j.bug?`Bug found`:j.exitCode===0?`No bugs found (see console for completion)`:`Error (see console)`:he?`Ready`:`Loading…`),pt=A||I?``:he===!1||j?.bug||j&&(!j.ok||j.exitCode!==0)?`bad`:j?.ok?`good`:``,mt=(0,Q.jsxs)(`div`,{className:ze?`blurb open`:`blurb`,children:[(0,Q.jsx)(`p`,{ref:Ue,children:me?`You are editing “${t.title}”. Explore the current source in Model, or Check again to find and replay its executions.`:t.blurb}),(Ve||ze)&&(0,Q.jsx)(`button`,{className:`more`,onClick:()=>Be(!ze),children:ze?`less`:`more`})]}),ht=!A&&(he===!1||j!==void 0&&!j.ok)&&re.length>0,gt=A||!!j||!!ye||he===!1,_t=j?.schedule&&!A&&!I&&(0,Q.jsxs)(`span`,{className:`downloads`,children:[(0,Q.jsx)(P0,{name:`${j.testCase}.schedule`,text:j.schedule}),j.traceText&&(0,Q.jsx)(P0,{name:`${j.testCase}.txt`,text:j.traceText}),j.traceJson&&(0,Q.jsx)(P0,{name:`${j.testCase}.trace.json`,text:j.traceJson})]}),vt=Ce?[`files`,`model`,`test`,`console`]:[`model`,`test`,`console`],yt=e=>e.slice(e.lastIndexOf(`/`)+1),bt=new Set(ut.map(yt).filter((e,t,n)=>n.indexOf(e)!==t)),L=(0,Q.jsxs)(`div`,{className:We?`controls options-open`:`controls`,children:[(0,Q.jsxs)(`div`,{className:`run-bar`,children:[(0,Q.jsxs)(`label`,{className:`tc`,children:[(0,Q.jsx)(`span`,{className:`lbl`,children:`Test case`}),(0,Q.jsxs)(`select`,{value:v,onChange:e=>y(e.target.value),disabled:!f.length,"aria-label":`Test case`,children:[f.length===0&&(0,Q.jsx)(`option`,{value:v,children:v||`—`}),f.map(e=>(0,Q.jsx)(`option`,{value:e,children:e},e))]})]}),A?(0,Q.jsx)(`button`,{className:`danger run`,onClick:()=>e.cancel(),children:`Stop`}):(0,Q.jsx)(`button`,{className:`primary run`,onClick:tt,disabled:!v||he===!1||Ne,title:`Ctrl/⌘+Enter`,children:he===!1?re.length===1?`Fix 1 error`:re.length?`Fix ${re.length} errors`:`Fix errors`:`Check`})]}),(0,Q.jsxs)(`details`,{className:`options`,open:We,onToggle:e=>Ge(e.target.open),children:[(0,Q.jsxs)(`summary`,{children:[(0,Q.jsx)(`svg`,{className:`chevron`,width:`10`,height:`10`,viewBox:`0 0 10 10`,"aria-hidden":`true`,children:(0,Q.jsx)(`path`,{d:`M3 1.5 L6.5 5 L3 8.5`,fill:`none`,stroke:`currentColor`,strokeWidth:`1.6`,strokeLinecap:`round`,strokeLinejoin:`round`})}),`Options`,(0,Q.jsxs)(`span`,{className:`muted`,children:[` `,`· `,b,` effort`,w?` · seed ${S}`:``,D?` · strict`:``,T.trim()?` · ${T.trim()}`:``]})]}),(0,Q.jsxs)(`div`,{className:`options-grid`,children:[(0,Q.jsxs)(`label`,{children:[`Effort`,(0,Q.jsx)(`select`,{value:b,onChange:e=>x(e.target.value),children:s.map(e=>(0,Q.jsx)(`option`,{children:e},e))})]}),(0,Q.jsxs)(`label`,{children:[`Seed`,(0,Q.jsx)(`input`,{type:`number`,inputMode:`numeric`,value:S,onChange:e=>{C(Number(e.target.value)||0),ee(!0)}})]}),(0,Q.jsxs)(`label`,{className:`check`,children:[(0,Q.jsx)(`input`,{type:`checkbox`,checked:w,onChange:e=>ee(e.target.checked)}),`Keep seed`]}),(0,Q.jsxs)(`label`,{className:`check`,title:`Fail on lint findings and missing coverage, as the snappea CLI does. Off: they are shown as warnings and the check goes on.`,children:[(0,Q.jsx)(`input`,{type:`checkbox`,checked:D,onChange:e=>ne(e.target.checked)}),`Strict checks`]}),(0,Q.jsxs)(`label`,{className:`span-all`,children:[`Extra flags`,(0,Q.jsx)(`input`,{value:T,placeholder:`e.g. --timed`,onChange:e=>E(e.target.value),spellCheck:!1,autoCapitalize:`off`,autoCorrect:`off`})]})]})]})]}),xt=gt&&(0,Q.jsxs)(`div`,{className:`status-line`,children:[(0,Q.jsx)(`span`,{className:`status ${pt}`,children:ft}),A&&!!xe?.time_limit&&(0,Q.jsx)(`span`,{className:`progress`,role:`progressbar`,"aria-label":`Time used`,"aria-valuemin":0,"aria-valuemax":100,"aria-valuenow":Math.round(Math.min(1,xe.elapsed/xe.time_limit)*100),children:(0,Q.jsx)(`span`,{style:{width:`${Math.min(1,xe.elapsed/xe.time_limit)*100}%`}})}),!A&&(he===!1||j&&!j.ok)&&re[0]&&(0,Q.jsxs)(`button`,{className:`diag`,onClick:()=>at(re[0].file,re[0].line),children:[re[0].file,`:`,re[0].line,` `,re[0].message]}),j&&!A&&!ht&&(0,Q.jsxs)(`span`,{className:`muted`,children:[(j.millis/1e3).toFixed(2),` s`]}),!Ce&&!j?.schedules&&_t]});return(0,Q.jsxs)(`div`,{className:`app`,...ct,children:[Je&&(0,Q.jsx)(`div`,{className:`drop-overlay`,"aria-hidden":`true`,children:(0,Q.jsx)(`div`,{children:`Drop .p files, a folder or a .zip to open them`})}),(0,Q.jsxs)(`header`,{className:`top`,children:[(0,Q.jsxs)(`a`,{className:`brand`,href:`./`,"aria-label":`Snap Pea home`,children:[(0,Q.jsx)(_0,{}),(0,Q.jsx)(`span`,{className:`brand-name`,children:`Playground`})]}),(0,Q.jsxs)(`select`,{className:`demo-select`,value:t.id,onChange:e=>ot(e.target.value),"aria-label":`Demo`,children:[t===m&&(0,Q.jsx)(`option`,{value:m.id,children:m.title}),p.map(e=>(0,Q.jsx)(`option`,{value:e.id,children:e.title},e.id))]}),(0,Q.jsx)(`button`,{className:`ghost open-files`,onClick:()=>Ze.current?.click(),title:`Open .p files or a .zip (or drop them anywhere)`,children:`Open files`}),(0,Q.jsx)(`input`,{ref:Ze,type:`file`,multiple:!0,accept:`.p,.zip,.toml,.json,.txt,.md`,hidden:!0,onChange:e=>{let t=e.target.files;t?.length&&st(te(t)),e.target.value=``}}),Ke&&(0,Q.jsx)(`span`,{className:`share-note`,title:`The project is over 32k characters compressed, so the page URL no longer holds your edits.`,children:`Too big to link`}),(0,Q.jsx)(`div`,{className:`spacer`}),(0,Q.jsx)(`a`,{className:`button ghost docs-link`,href:`./docs/overview.html`,children:`Docs`}),(0,Q.jsxs)(`a`,{className:`button ghost gh`,href:T0,target:`_blank`,rel:`noreferrer`,"aria-label":`GitHub`,children:[(0,Q.jsx)(`svg`,{width:`20`,height:`20`,viewBox:`0 0 16 16`,"aria-hidden":`true`,fill:`currentColor`,children:(0,Q.jsx)(`path`,{d:`M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z`})}),(0,Q.jsx)(`span`,{className:`gh-text`,children:`GitHub`})]})]}),!Ce&&mt,(0,Q.jsxs)(`main`,{ref:ke,className:`panes tab-${M}`,style:Ce?void 0:{gridTemplateColumns:`minmax(0, ${N}fr) 0 minmax(0, ${1-N}fr)`},children:[(0,Q.jsxs)(`section`,{className:`pane editor-pane`,children:[Ce&&mt,(0,Q.jsxs)(`div`,{className:`file-tabs`,role:`tablist`,"aria-label":`Source files`,children:[ut.map(e=>{let t=dt.get(e)??0,n=yt(e);return(0,Q.jsxs)(`button`,{role:`tab`,"aria-selected":e===l,className:e===l?`file-tab active`:`file-tab`,title:t?`${e} · ${t} error${t===1?``:`s`}`:e,onClick:()=>d(e),children:[(0,Q.jsx)(`span`,{className:t?`file-name has-errors`:`file-name`,children:n}),bt.has(n)&&e.includes(`/`)&&(0,Q.jsx)(`span`,{className:`dir`,children:e.slice(0,e.lastIndexOf(`/`))}),t>0&&(0,Q.jsx)(`span`,{className:`file-errors`,"aria-label":`${t} errors`,children:t})]},e)}),(0,Q.jsx)(`button`,{className:`file-tab add`,onClick:lt,title:`New file`,"aria-label":`New file`,children:`+`})]}),l&&i[l]!==void 0&&(0,Q.jsx)(S1,{path:l,value:i[l],diagnostics:re.filter(e=>e.file===l),jump:Ie,onChange:(e,t)=>{F.current=!0,c(n=>({...n,[e]:t}))},onRun:tt})]}),!Ce&&(0,Q.jsx)(`div`,{className:`divider`,role:`separator`,"aria-orientation":`vertical`,"aria-label":`Resize editor and results`,"aria-valuemin":20,"aria-valuemax":80,"aria-valuenow":Math.round(N*100),tabIndex:0,title:`Drag to resize. Double-click to center.`,onPointerDown:rt,onDoubleClick:()=>it(.5),onKeyDown:e=>{if(e.key===`ArrowLeft`)it(N-.02);else if(e.key===`ArrowRight`)it(N+.02);else return;e.preventDefault()},children:(0,Q.jsx)(`i`,{"aria-hidden":`true`})}),(0,Q.jsxs)(`section`,{className:`pane run-pane`,children:[(0,Q.jsx)(`div`,{className:`out-head`,children:(0,Q.jsxs)(`div`,{className:`out-tabs`,role:`tablist`,children:[vt.map(e=>(0,Q.jsxs)(`button`,{role:`tab`,"aria-selected":M===e,className:M===e?`out-tab active`:`out-tab`,onClick:()=>Te(e),children:[(0,Q.jsx)(T1,{name:k0[e]}),O0[e],e===`files`&&re.length>0&&(0,Q.jsx)(`span`,{className:`badge`,children:re.length}),e===`test`&&j?.bug&&!I&&(0,Q.jsx)(`span`,{className:`bug-dot`,"aria-label":`bug found`}),e===`test`&&A&&(0,Q.jsx)(`span`,{className:`run-dot`,"aria-label":`checking`})]},e)),Ce&&(0,Q.jsx)(`button`,{className:We?`out-tab gear active`:`out-tab gear`,onClick:()=>Ge(!We),"aria-expanded":We,"aria-label":`Checker options`,title:`Checker options`,children:(0,Q.jsxs)(`svg`,{width:`20`,height:`20`,viewBox:`0 0 24 24`,"aria-hidden":`true`,fill:`none`,stroke:`currentColor`,strokeWidth:`1.8`,strokeLinecap:`round`,strokeLinejoin:`round`,children:[(0,Q.jsx)(`path`,{d:`M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0`}),(0,Q.jsx)(`circle`,{cx:`16`,cy:`6`,r:`2`}),(0,Q.jsx)(`circle`,{cx:`10`,cy:`12`,r:`2`}),(0,Q.jsx)(`circle`,{cx:`18`,cy:`18`,r:`2`})]})})]})}),Ce&&L,(0,Q.jsxs)(`div`,{className:`output output-${M}`,children:[M===`model`&&(0,Q.jsx)(h0,{model:se===pe?ae:void 0,testCase:v,pending:se!==pe,onOpen:e=>at(e.file,e.line)}),M===`test`&&(0,Q.jsxs)(`div`,{className:`test-pane`,children:[!Ce&&L,!(j?.traceJson&&!A)&&xt,j?.traceJson&&!A?(0,Q.jsx)(m0,{json:j.traceJson,schedules:j.schedules,bug:j.bug,downloads:_t,status:xt,model:de,stale:I,view:Ee===`sequence`?`messages`:`diagram`,onViewChange:e=>De(e===`messages`?`sequence`:`replay`),onOpenLocation:at}):!A&&(0,Q.jsx)(`div`,{className:`test-empty`,children:he===!1?(0,Q.jsx)(`p`,{children:`Fix the errors marked in the editor, then run Check.`}):j||ye?(0,Q.jsxs)(`p`,{children:[`This run recorded no execution to replay.`,` `,(0,Q.jsx)(`button`,{className:`link`,onClick:()=>Te(`console`),children:`Open Console`}),` for the checker's output.`]}):(0,Q.jsxs)(Q.Fragment,{children:[(0,Q.jsxs)(`p`,{children:[(0,Q.jsx)(`strong`,{children:`Check`}),` runs the selected test case over many schedules and looks for a failing one.`]}),(0,Q.jsx)(`p`,{className:`muted`,children:`Then step through it here, as a replay or as a sequence diagram. Shortcut: Ctrl/⌘+Enter in the editor.`})]})})]}),M===`console`&&(0,Q.jsx)(b0,{entries:Ae,busy:Ne,onCommand:nt,onStop:()=>e.cancel(),onOpenLocation:at})]})]})]})]})}function P0({name:e,text:t}){let n=(0,u.useMemo)(()=>URL.createObjectURL(new Blob([t],{type:`text/plain`})),[t]);return(0,u.useEffect)(()=>()=>URL.revokeObjectURL(n),[n]),(0,Q.jsxs)(`a`,{className:`download`,href:n,download:e,title:`Download ${e}`,children:[`⤓ `,e.slice(e.indexOf(`.`)+1)]})}function F0(e){let t=e.time_limit?`${e.elapsed.toFixed(1)} of ${e.time_limit} s`:`${e.elapsed.toFixed(1)} s`;if(e.phase===`mutation`)return`Mutation testing: ${e.detected} of ${e.mutants} mutants detected · ${t}`;let n=e.schedules.toLocaleString(`en-US`),r=e.bugs?` · ${e.bugs} bug${e.bugs===1?``:`s`}`:``;return`Checking ${e.test_case}: ${n} schedule${e.schedules===1?``:`s`}${r} · ${t}`}(0,d.createRoot)(document.getElementById(`root`)).render((0,Q.jsx)(u.StrictMode,{children:(0,Q.jsx)(N0,{})}));