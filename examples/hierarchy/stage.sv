module hierarchy_stage(input logic clk, input logic [7:0] data, output logic [7:0] result);
  hierarchy_register u_register(.clk(clk), .data(data), .result(result));
endmodule
module hierarchy_register(input logic clk, input logic [7:0] data, output logic [7:0] result);
  always_ff @(posedge clk) result <= data;
endmodule
