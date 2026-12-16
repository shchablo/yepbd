module hierarchy_top(input logic clk, input logic [7:0] data, output logic [7:0] result);
  logic [7:0] middle;
  hierarchy_stage first(.clk(clk), .data(data), .result(middle));
  hierarchy_stage second(.clk(clk), .data(middle), .result(result));
endmodule
