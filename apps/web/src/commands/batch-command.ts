import { Command, type CommandResult } from "./base-command";

export class BatchCommand extends Command {
	private executedCommands: Command[] = [];

	constructor(private commands: Command[]) {
		super();
	}

	execute(): CommandResult | undefined {
		this.executedCommands = [];
		let latestSelectionResult: CommandResult | undefined;

		try {
			for (const command of this.commands) {
				const result = command.execute();
				if (result?.status === "rejected" || result?.status === "unchanged") {
					this.rollbackExecuted();
					return { status: result.status };
				}
				this.executedCommands.push(command);
				if (result?.selection !== undefined) {
					latestSelectionResult = result;
				}
			}
		} catch (error) {
			this.rollbackExecuted();
			throw error;
		}

		return latestSelectionResult;
	}

	undo(): void {
		const toUndo = this.executedCommands.length > 0 ? this.executedCommands : this.commands;
		for (const command of [...toUndo].reverse()) {
			command.undo();
		}
	}

	redo(): CommandResult | undefined {
		this.executedCommands = [];
		let latestSelectionResult: CommandResult | undefined;

		try {
			for (const command of this.commands) {
				const result = command.redo();
				if (result?.status === "rejected" || result?.status === "unchanged") {
					this.rollbackExecuted();
					return { status: result.status };
				}
				this.executedCommands.push(command);
				if (result?.selection !== undefined) {
					latestSelectionResult = result;
				}
			}
		} catch (error) {
			this.rollbackExecuted();
			throw error;
		}

		return latestSelectionResult;
	}

	private rollbackExecuted(): void {
		for (const completed of [...this.executedCommands].reverse()) {
			try {
				completed.undo();
			} catch (rollbackError) {
				console.error("[BatchCommand] rollback of child command failed:", rollbackError);
			}
		}
		this.executedCommands = [];
	}
}
