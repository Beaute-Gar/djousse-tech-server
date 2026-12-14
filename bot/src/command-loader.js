'use strict';

const cmdHandler = require('./handlers/command-handler');

module.exports = {
  findCommand: (name) => cmdHandler.find(name),
  find: (name) => cmdHandler.find(name),
  loadCommands: () => cmdHandler.loadCommands(),
  get commands() { return cmdHandler.commands; },
  get defaultCommands() { return ['menu', 'kick']; }
};
